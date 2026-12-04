/**
 * Muffle document_start orchestrator.
 * Resolves the active profile for location.hostname as early as possible,
 * applies html[data-muffle-*] attributes to prevent flash-of-uncalm-content,
 * coordinates the 4 calming modules, and updates live on storage/Hush changes.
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
    HUSH: "data-muffle-hush",
    MOTION: "data-muffle-motion",
    VISUALS: "data-muffle-visuals",
    TYPOGRAPHY: "data-muffle-typography",
    CLUTTER: "data-muffle-clutter"
  });

  const CSS_VARS = Object.freeze([
    "--muffle-saturation",
    "--muffle-brightness",
    "--muffle-warmth"
  ]);

  let currentTabHush = false;
  /** @type {any} */
  let currentProfile = null;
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
      g.MuffleVisual,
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
    const scannable = [g.MuffleMotion, g.MuffleTypography, g.MuffleClutter].filter(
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
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) {
            if (node.id === "muffle-visual-overlay" || node.hasAttribute("data-muffle-gif-canvas")) {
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
      subtree: true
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
      setAttrFlag(root, ATTRIBUTES.HUSH, Boolean(profile.hushMax));
      setAttrFlag(root, ATTRIBUTES.MOTION, Boolean(profile.freezeMotion));
      setAttrFlag(root, ATTRIBUTES.VISUALS, Boolean(profile.softenVisuals?.enabled));
      setAttrFlag(root, ATTRIBUTES.TYPOGRAPHY, Boolean(profile.calmTypography));
      setAttrFlag(root, ATTRIBUTES.CLUTTER, Boolean(profile.clearClutter));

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
  }

  /**
   * Resolve and apply the active profile for the current hostname and tab Hush state.
   * Guards against out-of-order async resolutions.
   * @returns {Promise<void>}
   */
  async function syncProfile() {
    const seq = ++syncSeq;
    try {
      const hostname = globalThis.location?.hostname || "";
      const profile = await storage.resolveForHostname(hostname, currentTabHush);
      if (seq !== syncSeq) return;
      applyProfile(profile);
    } catch {
      // Ignore transient storage errors on restricted frames.
    }
  }

  /**
   * Query the background service worker for this tab's persisted Hush state.
   */
  function queryInitialTabHush() {
    if (!chromeApi?.runtime?.sendMessage) return;
    try {
      chromeApi.runtime.sendMessage({ type: "MUFFLE_GET_TAB_HUSH" }, (response) => {
        if (chromeApi.runtime.lastError) return;
        const nextHush = Boolean(response?.hushMax);
        if (nextHush !== currentTabHush) {
          currentTabHush = nextHush;
          syncProfile();
        }
      });
    } catch {
      // Extension context may be invalidated on reload.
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

  // Initial document_start resolution + tab Hush check.
  syncProfile();
  queryInitialTabHush();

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
      }
    );
  }

  // Live updates from background command (Alt+Shift+H) or popup queries.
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

        if (message.type === "MUFFLE_SET_TAB_HUSH") {
          currentTabHush = Boolean(message.hushMax);
          syncProfile().then(() => sendResponse({ ok: true }));
          return true;
        }

        if (message.type === "MUFFLE_GET_STATUS") {
          sendResponse({
            hostname: globalThis.location?.hostname || "",
            tabHush: currentTabHush,
            profile: currentProfile
          });
          return false;
        }

        return false;
      }
    );
  }

  /** @type {any} */ (globalThis).MuffleOrchestrator = {
    getCurrentProfile: () => currentProfile,
    isTabHush: () => currentTabHush,
    syncProfile
  };
})();
