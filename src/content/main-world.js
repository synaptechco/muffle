/**
 * Muffle main-world guard.
 *
 * Runs in the page's own JavaScript world (manifest "world": "MAIN") so it can
 * reach things the isolated content script cannot:
 * - Animation loops: requestAnimationFrame callbacks (canvas, WebGL, Lottie,
 *   GSAP, JS tickers) run only while the user is actively scrolling, clicking
 *   or typing, plus a short grace period. When the page is idle, loops wait.
 * - Lottie players: paused outright.
 * - Surprise sound: `new Audio().play()` and Web Audio sources that start
 *   without a click are muted or skipped.
 * - Notification permission prompts that appear without a click are declined
 *   quietly (the browser prompt never shows).
 *
 * It is told what to do only through attributes Muffle's content script sets
 * on <html>. It has no access to extension APIs and sends nothing anywhere;
 * it reports a tally back with a DOM event the content script listens for.
 * When Muffle is turned off every wrapper becomes a pass-through.
 */
(() => {
  const w = /** @type {any} */ (window);
  if (w.__muffleMainWorld) return;
  Object.defineProperty(w, "__muffleMainWorld", { value: true });

  const root = document.documentElement;
  const state = { motion: false, audio: false, clutter: false };

  /** Grace after the page starts, so entrance and layout work can finish. */
  const LOAD_GRACE_MS = 4000;
  /** Grace after each user input, so motion follows the user. */
  const INPUT_GRACE_MS = 1500;

  const stats = { loops: 0, lottie: 0, sounds: 0, prompts: 0 };

  /** @returns {number} */
  const now = () => performance.now();
  let lastIntent = now() + LOAD_GRACE_MS - INPUT_GRACE_MS;

  /** @returns {boolean} */
  function hasUserGesture() {
    return Boolean(/** @type {any} */ (navigator).userActivation?.isActive);
  }

  /**
   * Read on/off state from the content script's <html> attributes.
   */
  function readState() {
    const html = document.documentElement || root;
    const on = html?.getAttribute("data-muffle-enabled") === "true";
    const wasMotion = state.motion;
    const wasAudio = state.audio;
    state.motion = on && html.getAttribute("data-muffle-motion") === "true";
    state.audio = on && html.getAttribute("data-muffle-audio") === "true";
    state.clutter = on && html.getAttribute("data-muffle-clutter") === "true";
    if (wasMotion && !state.motion) {
      flushLoops();
      resumeLottie();
    } else if (!wasMotion && state.motion) {
      pauseLottie();
    }
    if (wasAudio && !state.audio) {
      for (const media of mutedMedia) media.muted = false;
      mutedMedia.clear();
    }
    if (!on) {
      stats.loops = 0;
      stats.sounds = 0;
      stats.prompts = 0;
      report();
    }
  }

  // ---------- Reporting ----------

  let reportTimer = 0;
  function report() {
    if (reportTimer) return;
    reportTimer = setTimeout(() => {
      reportTimer = 0;
      document.dispatchEvent(
        new CustomEvent("muffle:main-stats", { detail: JSON.stringify(stats) })
      );
    }, 250);
  }

  // ---------- Animation loops ----------

  const nativeRaf = w.requestAnimationFrame?.bind(w);
  const nativeCancel = w.cancelAnimationFrame?.bind(w);
  /** @type {Map<number, FrameRequestCallback>} */
  const held = new Map();
  let fakeId = 0;

  /** @returns {boolean} */
  function shouldHold() {
    return state.motion && now() - lastIntent > INPUT_GRACE_MS;
  }

  function flushLoops() {
    if (held.size === 0 || !nativeRaf) return;
    const callbacks = [...held.values()];
    held.clear();
    for (const cb of callbacks) nativeRaf(cb);
  }

  if (nativeRaf && nativeCancel) {
    w.requestAnimationFrame = function requestAnimationFrame(/** @type {FrameRequestCallback} */ cb) {
      if (!shouldHold()) return nativeRaf(cb);
      const id = --fakeId;
      held.set(id, cb);
      if (held.size > stats.loops) {
        stats.loops = held.size;
        report();
      }
      return id;
    };
    w.cancelAnimationFrame = function cancelAnimationFrame(/** @type {number} */ id) {
      if (id < 0) {
        held.delete(id);
      } else {
        nativeCancel(id);
      }
    };
  }

  /** User did something deliberate: let held loops run again. */
  function onIntent() {
    lastIntent = now();
    flushLoops();
  }
  // pointerover fires once per element the pointer enters, so menus that
  // open on hover with script animation still run (drift treats pointer
  // movement as the user's doing too).
  const INTENT_EVENTS = ["wheel", "scroll", "keydown", "pointerdown", "pointerover", "touchstart", "touchmove"];

  // ---------- Lottie ----------

  /** @type {Set<any>} */
  const pausedPlayers = new Set();
  let lottieFrozen = false;

  function pauseLottie() {
    if (!state.motion) return;
    const lib = w.lottie || w.bodymovin;
    if (lib && typeof lib.freeze === "function" && !lottieFrozen) {
      try {
        lib.freeze();
        lottieFrozen = true;
        stats.lottie += lib.getRegisteredAnimations?.().length || 1;
      } catch {
        // Ignore.
      }
    }
    document
      .querySelectorAll("lottie-player, dotlottie-player, dotlottie-wc")
      .forEach((el) => {
        const player = /** @type {any} */ (el);
        if (pausedPlayers.has(player) || typeof player.pause !== "function") return;
        try {
          player.pause();
          pausedPlayers.add(player);
          stats.lottie++;
        } catch {
          // Ignore.
        }
      });
    report();
  }

  function resumeLottie() {
    const lib = w.lottie || w.bodymovin;
    if (lottieFrozen && lib && typeof lib.unfreeze === "function") {
      try {
        lib.unfreeze();
      } catch {
        // Ignore.
      }
    }
    lottieFrozen = false;
    for (const player of pausedPlayers) {
      try {
        player.play();
      } catch {
        // Ignore.
      }
    }
    pausedPlayers.clear();
    stats.lottie = 0;
    report();
  }

  // Lottie loads late and players are added over time; check occasionally.
  setInterval(() => {
    if (state.motion && document.visibilityState === "visible") pauseLottie();
  }, 2000);

  // ---------- Sound ----------

  /** @type {WeakSet<HTMLMediaElement>} */
  const userMedia = new WeakSet();
  /** @type {Set<HTMLMediaElement>} */
  const mutedMedia = new Set();

  const mediaProto = w.HTMLMediaElement?.prototype;
  const nativePlay = mediaProto?.play;
  if (nativePlay) {
    mediaProto.play = function play() {
      const media = /** @type {HTMLMediaElement} */ (this);
      if (hasUserGesture()) {
        userMedia.add(media);
        if (mutedMedia.delete(media)) media.muted = false;
      } else if (state.audio && !userMedia.has(media) && !media.muted && media.volume > 0) {
        media.muted = true;
        mutedMedia.add(media);
        stats.sounds++;
        report();
      }
      return nativePlay.apply(this, arguments);
    };
  }

  /** @type {WeakSet<BaseAudioContext>} */
  const userContexts = new WeakSet();
  for (const name of ["AudioContext", "webkitAudioContext"]) {
    const Native = w[name];
    if (typeof Native !== "function") continue;
    const Wrapped = class extends Native {
      constructor(/** @type {any[]} */ ...args) {
        super(...args);
        if (hasUserGesture()) userContexts.add(/** @type {any} */ (this));
      }
    };
    Object.defineProperty(Wrapped, "name", { value: name });
    w[name] = Wrapped;
    // Sites often create a context at load and unlock it with resume() on a
    // click, then play sounds later. A resume() during a click counts as the
    // user starting sound for that context.
    const nativeResume = Native.prototype?.resume;
    if (typeof nativeResume === "function") {
      Native.prototype.resume = function resume() {
        if (hasUserGesture()) userContexts.add(/** @type {any} */ (this));
        return nativeResume.apply(this, arguments);
      };
    }
  }
  /** Source nodes whose start() Muffle skipped; their stop() must not throw. */
  /** @type {WeakSet<AudioScheduledSourceNode>} */
  const skippedSources = new WeakSet();
  const sourceProto = w.AudioScheduledSourceNode?.prototype;
  const nativeStart = sourceProto?.start;
  const nativeStop = sourceProto?.stop;
  if (nativeStart) {
    sourceProto.start = function start() {
      const node = /** @type {AudioScheduledSourceNode} */ (this);
      if (hasUserGesture()) {
        userContexts.add(node.context);
      } else if (state.audio && !userContexts.has(node.context)) {
        skippedSources.add(node);
        stats.sounds++;
        report();
        return undefined;
      }
      skippedSources.delete(node);
      return nativeStart.apply(this, arguments);
    };
  }
  if (nativeStop) {
    sourceProto.stop = function stop() {
      // The browser throws InvalidStateError for stop() before start(); the
      // page did call start(), so act as if the sound played and ended.
      if (skippedSources.has(/** @type {any} */ (this))) return undefined;
      return nativeStop.apply(this, arguments);
    };
  }

  // ---------- Notification prompts ----------

  const NativeNotification = w.Notification;
  const nativeRequest = NativeNotification?.requestPermission;
  if (typeof nativeRequest === "function") {
    NativeNotification.requestPermission = function requestPermission(/** @type {any} */ callback) {
      if (state.clutter && !hasUserGesture() && NativeNotification.permission === "default") {
        stats.prompts++;
        report();
        const result = Promise.resolve("default");
        if (typeof callback === "function") result.then(callback);
        return result;
      }
      return nativeRequest.apply(NativeNotification, arguments);
    };
  }

  // ---------- Wiring ----------

  const attrObserver = new MutationObserver(readState);
  /** @type {Element | null} */
  let watchedRoot = null;

  /**
   * Follow the current <html>. document.open() (common in ad frames) swaps in
   * a new one and erases listeners on the document and window, so re-attach.
   */
  function watchRoot() {
    const html = document.documentElement;
    if (!html || html === watchedRoot) return;
    watchedRoot = html;
    attrObserver.disconnect();
    attrObserver.observe(html, {
      attributes: true,
      attributeFilter: [
        "data-muffle-enabled",
        "data-muffle-motion",
        "data-muffle-audio",
        "data-muffle-clutter"
      ]
    });
    for (const type of INTENT_EVENTS) {
      w.addEventListener(type, onIntent, { capture: true, passive: true });
    }
    readState();
  }

  watchRoot();
  new MutationObserver(watchRoot).observe(document, { childList: true });
})();
