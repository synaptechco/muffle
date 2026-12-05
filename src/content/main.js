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
   * Flush queued SPA DOM mutations to active modules.
   */
  function flushPendingMutations() {
    flushTimer = null;
    if (!currentProfile?.enabled) {
      pendingRoots.clear();
      return;
    }
    const g = /** @type {any} */ (globalThis);
    const scannable = [
      g.MuffleMotion,
      g.MuffleDrift,
      g.MuffleSound,
      g.MuffleReading,
      g.MuffleTypography,
      g.MuffleClutter
    ].filter(
      (m) => m && typeof m.scan === "function" && m.isActive?.()
    );
    if (scannable.length === 0) {
      pendingRoots.clear();
      return;
    }

    for (const root of pendingRoots) {
      for (const mod of scannable) {
        mod.scan(root);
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

    spaObserver.observe(document.documentElement, {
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

    for (const mod of getModules()) {
      if (typeof mod.update === "function") {
        mod.update(profile);
      }
    }

    updateSpaObserver(Boolean(profile?.enabled));
    applyHiddenSelectors();
  }

  /**
   * Apply (or lift) the user's hidden elements; only while Muffle is on here.
   */
  function applyHiddenSelectors() {
    const picker = /** @type {any} */ (globalThis).MufflePicker;
    if (!picker || !document.documentElement) return;
    picker.applyHidden(currentProfile?.enabled ? hiddenSelectors : []);
  }

  /**
   * Reload the hidden-selector list for this site from storage.
   * @returns {Promise<void>}
   */
  async function syncHidden() {
    try {
      hiddenSelectors = await storage.getHiddenSelectors(globalThis.location?.hostname || "");
      applyHiddenSelectors();
    } catch {
      // Ignore storage errors on restricted frames.
    }
  }

  /**
   * How many things Muffle has calmed on this page, by kind.
   * @returns {{ motion: number, sound: number, clutter: number, ads: number, images: number, hidden: number }}
   */
  function getCounts() {
    const g = /** @type {any} */ (globalThis);
    /** @param {any} mod @param {string} [fn] */
    const n = (mod, fn = "count") => (mod && typeof mod[fn] === "function" ? Number(mod[fn]()) || 0 : 0);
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
      const hostname = globalThis.location?.hostname || "";
      const profile = await storage.resolveForHostname(hostname);
      if (seq !== syncSeq) return;
      applyProfile(profile);
    } catch {
      // Ignore transient storage errors on restricted frames.
    }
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

  // Tally from the main-world guard.
  document.addEventListener("muffle:main-stats", (event) => {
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
  });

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

  /** @type {any} */ (globalThis).MuffleOrchestrator = {
    getCurrentProfile: () => currentProfile,
    getCounts,
    syncProfile
  };
})();
