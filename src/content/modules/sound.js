/**
 * Muffle Sound module (isolated world):
 * - Silences <audio>/<video> in the page that start making sound without a
 *   click or key press: audio is paused, video is muted (Freeze Motion decides
 *   separately whether the picture keeps moving).
 * - Media the user started themselves is remembered and never touched again,
 *   so playlists keep advancing.
 * - Sound from detached `new Audio()` and Web Audio is handled by the
 *   main-world guard (main-world.js), which reads html[data-muffle-audio].
 * - Cleanly reversible: only what Muffle muted is unmuted.
 */
(() => {
  let active = false;

  /** @type {Set<HTMLMediaElement>} */
  const mutedByMuffle = new Set();
  /** @type {Set<HTMLMediaElement>} */
  const pausedByMuffle = new Set();
  /** @type {WeakSet<HTMLMediaElement>} */
  const userStarted = new WeakSet();

  /**
   * True while the user has just interacted with the page (click, key press).
   * @returns {boolean}
   */
  function hasUserGesture() {
    const activation = /** @type {any} */ (globalThis.navigator)?.userActivation;
    return Boolean(activation?.isActive);
  }

  /**
   * Silence one media element that is making sound on its own.
   * @param {HTMLMediaElement} media
   */
  function silence(media) {
    if (media.muted || media.volume === 0) return;
    const isAudio = typeof HTMLAudioElement !== "undefined" && media instanceof HTMLAudioElement;
    if (isAudio) {
      try {
        media.pause();
        pausedByMuffle.add(media);
      } catch {
        // Ignore media errors.
      }
    } else {
      media.muted = true;
      mutedByMuffle.add(media);
    }
  }

  /**
   * Capture-phase listener for play and volume changes.
   * @param {Event} event
   */
  function onMediaEvent(event) {
    if (!active) return;
    const target = event.target;
    if (typeof HTMLMediaElement === "undefined" || !(target instanceof HTMLMediaElement)) return;
    if (hasUserGesture()) {
      userStarted.add(target);
      // The user unmuted or played it: hand control back.
      mutedByMuffle.delete(target);
      pausedByMuffle.delete(target);
      return;
    }
    if (userStarted.has(target)) return;
    if (event.type === "play" || event.type === "playing" || event.type === "volumechange") {
      if (!target.paused) silence(target);
    }
  }

  /**
   * Scan a subtree for media already playing with sound.
   * @param {ParentNode} root
   */
  function scan(root) {
    if (!active || !root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll("audio, video").forEach((node) => {
      const media = /** @type {HTMLMediaElement} */ (node);
      if (userStarted.has(media)) return;
      if (media.hasAttribute("autoplay") && media.tagName === "AUDIO") {
        media.autoplay = false;
      }
      if (!media.paused) silence(media);
    });
  }

  /**
   * Attach or detach the document-level media listeners.
   * @param {boolean} on
   */
  function setListeners(on) {
    if (typeof document.addEventListener !== "function") return;
    for (const type of ["play", "playing", "volumechange"]) {
      if (on) {
        document.addEventListener(type, onMediaEvent, true);
      } else {
        document.removeEventListener(type, onMediaEvent, true);
      }
    }
  }

  /**
   * Unmute everything Muffle muted.
   */
  function revertAll() {
    for (const media of mutedByMuffle) {
      media.muted = false;
    }
    mutedByMuffle.clear();
    pausedByMuffle.clear();
  }

  /**
   * Update module state from the resolved MuffleProfile.
   * @param {any} profile
   */
  function update(profile) {
    const shouldEnable = Boolean(profile?.enabled && profile?.silenceAudio);
    if (shouldEnable === active) {
      if (active && document.body) scan(document.body);
      return;
    }
    active = shouldEnable;
    setListeners(active);
    if (active) {
      scan(document.body || document.documentElement);
    } else {
      revertAll();
    }
  }

  /** @type {any} */ (globalThis).MuffleSound = {
    update,
    scan,
    isActive: () => active,
    count: () => mutedByMuffle.size + pausedByMuffle.size
  };
})();
