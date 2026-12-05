/**
 * Muffle document_start orchestrator.
 * Resolves the active profile for location.hostname as early as possible,
 * applies html[data-muffle-*] attributes to prevent flash-of-uncalm-content,
 * coordinates the calming modules, and updates live on storage changes.
 * Also hosts the element picker, in-page toasts and the "calmed" tally.
 */
(() => {
  const chromeApi = /** @type {any} */ (globalThis).chrome;
  const defaults = /** @type {any} */ (globalThis).MuffleDefaults;
  const storage = /** @type {any} */ (globalThis).MuffleStorage;

  if (!defaults || !storage) {
    return;
  }

  const ATTRIBUTES = Object.freeze({
    ENABLED: "data-muffle-enabled",
    MOTION: "data-muffle-motion",
    AUDIO: "data-muffle-audio",
    VISUALS: "data-muffle-visuals",
    IMAGES: "data-muffle-images",
    TYPOGRAPHY: "data-muffle-typography",
    READING: "data-muffle-reading",
    CLUTTER: "data-muffle-clutter",
    ADS: "data-muffle-ads"
  });

  const CSS_VARS = Object.freeze([
    "--muffle-saturation",
    "--muffle-brightness",
    "--muffle-warmth"
  ]);

  /** @type {any} */
  let currentProfile = null;
  /** Selectors the user hid on this site with the picker. */
  /** @type {string[]} */
  let hiddenSelectors = [];
  /** Tally reported by the main-world guard (animation loops, sounds...). */
  let mainStats = { loops: 0, lottie: 0, sounds: 0, prompts: 0 };
  let syncSeq = 0;

  /** @type {MutationObserver | null} */
  let spaObserver = null;
  /** @type {Set<ParentNode>} */
  const pendingRoots = new Set();
  /** @type {number | null} */
  let flushTimer = null;
  /** The <html> Muffle last calmed; a new one means document.open() replaced it. */
  /** @type {Element | null} */
  let boundRoot = null;

  /**
   * Toggle a boolean data attribute on an element.
   * @param {HTMLElement} root
   * @param {string} name
   * @param {boolean} active
   */
  function setAttrFlag(root, name, active) {
    if (active) {
      root.setAttribute(name, "true");
    } else {
      root.removeAttribute(name);
    }
  }

  /**
   * Return loaded calming module references.
   * @returns {any[]}
   */
  function getModules() {
    const g = /** @type {any} */ (globalThis);
    return [
      g.MuffleMotion,
      g.MuffleDrift,
      g.MuffleSound,
      g.MuffleVisual,
      g.MuffleReading,
      g.MuffleTypography,
      g.MuffleClutter
    ].filter(Boolean);
  }

  /**
   * Let each module forget elements the page has removed.
   */
  function pruneModules() {
    for (const mod of getModules()) {
      try {
        mod.prune?.();
      } catch {
        // A module that trips here still counts and scans.
      }
    }
  }

  /**
   * Flush queued SPA DOM mutations to active modules.
   */
  function flushPendingMutations() {
    flushTimer = null;
    if (!currentProfile?.enabled) {
      pendingRoots.clear();
      return;
    }
    pruneModules();
    const scannable = getModules().filter(
      (m) => typeof m.scan === "function" && m.isActive?.()
    );
    if (scannable.length === 0) {
      pendingRoots.clear();
      return;
    }

    for (const root of pendingRoots) {
      for (const mod of scannable) {
        try {
          mod.scan(root);
        } catch {
          // A module that trips on one node still scans the next.
        }
      }
    }
    pendingRoots.clear();
  }

  /**
   * Start or stop the SPA MutationObserver based on whether Muffle is enabled.
   * @param {boolean} enabled
   */
  function updateSpaObserver(enabled) {
    if (!enabled) {
      if (spaObserver) {
        spaObserver.disconnect();
        spaObserver = null;
      }
      pendingRoots.clear();
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      return;
    }

    if (spaObserver || !document.documentElement) return;

    spaObserver = new MutationObserver((mutations) => {
      if (document.documentElement && document.documentElement !== boundRoot) {
        rebindReplacedDocument();
        return;
      }
      for (const mutation of mutations) {
        // Lazy-loaded images swap in their real (possibly animated) src later.
        if (mutation.type === "attributes") {
          if (mutation.target instanceof HTMLImageElement) {
            pendingRoots.add(mutation.target);
          }
          continue;
        }
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) {
            if (
              node.id === "muffle-visual-overlay" ||
              node.hasAttribute("data-muffle-gif-canvas") ||
              node.hasAttribute("data-muffle-ui")
            ) {
              continue;
            }
            pendingRoots.add(node);
          }
        }
      }
      if (pendingRoots.size > 0 && flushTimer === null) {
        flushTimer = setTimeout(flushPendingMutations, 120);
      }
    });

    // Watch the document itself, not <html>, so a document.open() rewrite
    // (common in ad frames) is noticed instead of silently ending the watch.
    spaObserver.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "srcset"]
    });
  }

  /**
   * Apply or cleanly revert Muffle attributes, CSS variables, and modules on <html>.
   * @param {any} profile
   */
  function applyProfile(profile) {
    currentProfile = profile;
    const root = document.documentElement;
    if (!root) return;
    boundRoot = root;

    if (!profile || !profile.enabled) {
      for (const attr of Object.values(ATTRIBUTES)) {
        root.removeAttribute(attr);
      }
      for (const prop of CSS_VARS) {
        root.style.removeProperty(prop);
      }
    } else {
      setAttrFlag(root, ATTRIBUTES.ENABLED, true);
      setAttrFlag(root, ATTRIBUTES.MOTION, Boolean(profile.freezeMotion));
      setAttrFlag(root, ATTRIBUTES.AUDIO, Boolean(profile.silenceAudio));
      setAttrFlag(root, ATTRIBUTES.VISUALS, Boolean(profile.softenVisuals?.enabled));
      setAttrFlag(root, ATTRIBUTES.IMAGES, Boolean(profile.quietImages));
      setAttrFlag(root, ATTRIBUTES.TYPOGRAPHY, Boolean(profile.calmTypography));
      setAttrFlag(root, ATTRIBUTES.READING, Boolean(profile.easyReading));
      setAttrFlag(root, ATTRIBUTES.CLUTTER, Boolean(profile.clearClutter));
      setAttrFlag(root, ATTRIBUTES.ADS, Boolean(profile.quietAds));

      if (profile.softenVisuals?.enabled) {
        root.style.setProperty("--muffle-saturation", `${profile.softenVisuals.saturation}%`);
        root.style.setProperty("--muffle-brightness", `${profile.softenVisuals.brightness}%`);
        root.style.setProperty("--muffle-warmth", `${profile.softenVisuals.warmth}%`);
      } else {
        for (const prop of CSS_VARS) {
          root.style.removeProperty(prop);
        }
      }
    }

    // One module failing on an odd page must not leave the others off.
    for (const mod of getModules()) {
      if (typeof mod.update === "function") {
        try {
          mod.update(profile);
        } catch (error) {
          console.debug?.("Muffle: a calming module failed here", error);
        }
      }
    }

    updateSpaObserver(Boolean(profile?.enabled));
    applyHiddenSelectors();
  }

  /**
   * document.open() swapped in a new <html> and erased every listener on the
   * document and window. Cycle the modules off and on so each re-attaches
   * its listeners and re-marks the new page, then restore our own listeners.
   */
  function rebindReplacedDocument() {
    const profile = currentProfile;
    bindDocumentListeners();
    if (!profile?.enabled) {
      boundRoot = document.documentElement;
      return;
    }
    applyProfile({ ...profile, enabled: false });
    applyProfile(profile);
  }

  /**
   * Apply (or lift) the user's hidden elements; only while Muffle is on here.
   */
  function applyHiddenSelectors() {
    const picker = /** @type {any} */ (globalThis).MufflePicker;
    if (!picker || !document.documentElement) return;
    picker.applyHidden(currentProfile?.enabled ? hiddenSelectors : []);
  }

  /** @type {Promise<string> | null} */
  let hostnamePromise = null;

  /**
   * The hostname of the page the user is looking at. Frames (players, ads,
   * editors) follow the page they sit in, so "off for this site" reaches
   * them too. Chrome lists the top page in location.ancestorOrigins; in
   * Firefox a same-origin top can be read directly, and otherwise the
   * service worker answers from the tab's URL.
   * @returns {Promise<string>}
   */
  function pageHostname() {
    hostnamePromise ||= (async () => {
      const own = globalThis.location?.hostname || "";
      if (globalThis.top === globalThis.self) return own;
      const ancestors = globalThis.location?.ancestorOrigins;
      if (ancestors?.length) {
        try {
          return new URL(ancestors[ancestors.length - 1]).hostname;
        } catch {
          // An opaque ("null") origin: try the other ways.
        }
      }
      try {
        return /** @type {any} */ (globalThis.top).location.hostname;
      } catch {
        // Cross-origin top page.
      }
      try {
        const reply = await chromeApi?.runtime?.sendMessage?.({ type: "MUFFLE_TOP_HOSTNAME" });
        if (typeof reply?.hostname === "string") return reply.hostname;
      } catch {
        // Worker unavailable: fall back to the frame's own site.
      }
      return own;
    })();
    return hostnamePromise;
  }

  /**
   * Reload the hidden-selector list for this site from storage. Hidden
   * parts are picked in the top page and are paths within it, so frames,
   * which hold other pages, never apply them.
   * @returns {Promise<void>}
   */
  async function syncHidden() {
    if (!(/** @type {any} */ (globalThis).MufflePicker?.isTopFrame)) return;
    try {
      hiddenSelectors = await storage.getHiddenSelectors(globalThis.location?.hostname || "");
      applyHiddenSelectors();
    } catch {
      // Ignore storage errors on restricted frames.
    }
  }

  /**
   * How many things Muffle has calmed on this page, by kind.
   * @returns {{ motion: number, sound: number, clutter: number, ads: number, images: number, headings: number, hidden: number }}
   */
  function getCounts() {
    const g = /** @type {any} */ (globalThis);
    /** @param {any} mod @param {string} [fn] */
    const n = (mod, fn = "count") => (mod && typeof mod[fn] === "function" ? Number(mod[fn]()) || 0 : 0);
    pruneModules();
    let hidden = 0;
    if (currentProfile?.enabled) {
      for (const sel of hiddenSelectors) {
        try {
          hidden += document.querySelectorAll(sel).length;
        } catch {
          // Ignore invalid selectors.
        }
      }
    }
    return {
      motion: n(g.MuffleMotion) + n(g.MuffleDrift) + mainStats.loops + mainStats.lottie,
      sound: n(g.MuffleSound) + mainStats.sounds,
      clutter: n(g.MuffleClutter) + mainStats.prompts,
      ads: n(g.MuffleClutter, "countAds"),
      images: n(g.MuffleReading),
      headings: n(g.MuffleTypography),
      hidden
    };
  }

  /**
   * Resolve and apply the active profile for the current hostname.
   * Guards against out-of-order async resolutions.
   * @returns {Promise<void>}
   */
  async function syncProfile() {
    const seq = ++syncSeq;
    try {
      const profile = await storage.resolveForHostname(await pageHostname());
      if (seq !== syncSeq) return;
      applyProfile(profile);
    } catch {
      // Ignore transient storage errors on restricted frames.
    }
  }

  /**
   * Tally from the main-world guard.
   * @param {Event} event
   */
  function onMainStats(event) {
    try {
      const detail = JSON.parse(String(/** @type {CustomEvent} */ (event).detail || "{}"));
      mainStats = {
        loops: Number(detail.loops) || 0,
        lottie: Number(detail.lottie) || 0,
        sounds: Number(detail.sounds) || 0,
        prompts: Number(detail.prompts) || 0
      };
    } catch {
      // Ignore malformed events.
    }
  }

  /** Listeners on the document; safe to call again after document.open(). */
  function bindDocumentListeners() {
    document.addEventListener("muffle:main-stats", onMainStats);
  }

  // Ensure document.documentElement exists even in edge-case documents.
  if (!document.documentElement) {
    const observer = new MutationObserver(() => {
      if (document.documentElement) {
        observer.disconnect();
        if (currentProfile) {
          applyProfile(currentProfile);
        }
      }
    });
    observer.observe(document, { childList: true });
  }

  // Re-scan once DOM is ready so elements parsed after initial sync are covered.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      if (currentProfile?.enabled) {
        applyProfile(currentProfile);
      }
    });
  }

  // Initial document_start resolution.
  syncProfile();
  syncHidden();

  bindDocumentListeners();

  // Element picker: remember what the user hides, and let them undo.
  const picker = /** @type {any} */ (globalThis).MufflePicker;
  if (picker?.isTopFrame) {
    picker.setHandlers({
      /** @param {string} selector */
      pick: async (selector) => {
        const host = globalThis.location?.hostname || "";
        if (!host) return;
        try {
          await storage.addHiddenSelector(host, selector);
          picker.toast("Hidden on this site.", { undoSelector: selector });
        } catch {
          picker.toast("Couldn't hide that here.");
        }
      },
      /** @param {string} selector */
      undo: async (selector) => {
        const host = globalThis.location?.hostname || "";
        try {
          await storage.removeHiddenSelector(host, selector);
          picker.toast("Restored.");
        } catch {
          // Ignore.
        }
      }
    });
  }

  // Live updates when global settings or site overrides change in storage.
  if (chromeApi?.storage?.onChanged) {
    chromeApi.storage.onChanged.addListener(
      /**
       * @param {Record<string, unknown>} changes
       * @param {string} areaName
       */
      (changes, areaName) => {
        if (areaName !== "local") return;
        if (
          changes[storage.STORAGE_KEYS.GLOBAL] ||
          changes[storage.STORAGE_KEYS.SITES] ||
          changes[storage.STORAGE_KEYS.VERSION]
        ) {
          syncProfile();
        }
        if (changes[storage.STORAGE_KEYS.HIDDEN]) {
          syncHidden();
        }
      }
    );
  }

  // Status queries from the popup or devtools.
  if (chromeApi?.runtime?.onMessage) {
    chromeApi.runtime.onMessage.addListener(
      /**
       * @param {any} message
       * @param {any} _sender
       * @param {(response?: any) => void} sendResponse
       */
      (message, _sender, sendResponse) => {
        if (!message || typeof message.type !== "string") {
          return false;
        }

        if (message.type === "MUFFLE_GET_STATUS") {
          sendResponse({
            hostname: globalThis.location?.hostname || "",
            profile: currentProfile,
            counts: getCounts()
          });
          return false;
        }

        // Sent to every frame at once: ad slots, video players and embeds
        // calm themselves inside their own frames, so each reports its share.
        if (message.type === "MUFFLE_REPORT_COUNTS") {
          if (currentProfile?.enabled && chromeApi?.runtime?.sendMessage) {
            const counts = getCounts();
            const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
            if (total > 0) {
              try {
                const sent = chromeApi.runtime.sendMessage({ type: "MUFFLE_FRAME_COUNTS", counts });
                sent?.catch?.(() => {});
              } catch {
                // Popup closed in the meantime.
              }
            }
          }
          return false;
        }

        if (message.type === "MUFFLE_START_PICKER" && picker?.isTopFrame) {
          picker.startPicker();
          sendResponse({ ok: true });
          return false;
        }

        if (message.type === "MUFFLE_TOAST" && picker?.isTopFrame && typeof message.text === "string") {
          picker.toast(message.text);
          sendResponse({ ok: true });
          return false;
        }

        return false;
      }
    );
  }
})();
