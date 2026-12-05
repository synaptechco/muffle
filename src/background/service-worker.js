/**
 * Muffle background service worker (MV3).
 * Handles extension badge updates and keyboard shortcuts.
 * In Firefox the same file runs as a background script (see manifest
 * background.scripts), where importScripts doesn't exist and isn't needed.
 */
(() => {
  const g = /** @type {any} */ (globalThis);
  if (typeof g.importScripts === "function") {
    g.importScripts("../shared/defaults.js", "../shared/storage.js");
  }

  const chromeApi = /** @type {any} */ (globalThis).chrome;
  const storage = /** @type {any} */ (globalThis).MuffleStorage;

  const BADGE_COLORS = Object.freeze({
    ON: "#3d7a68"
  });

  /**
   * Check whether a tab URL is eligible for Muffle calming.
   * @param {string | undefined} url
   * @returns {boolean}
   */
  function isSupportedUrl(url) {
    if (!url || typeof url !== "string") return false;
    try {
      const parsed = new URL(url);
      return (
        parsed.protocol === "http:" ||
        parsed.protocol === "https:" ||
        parsed.protocol === "file:"
      );
    } catch {
      return false;
    }
  }

  /**
   * Extract hostname from a URL string.
   * @param {string | undefined} url
   * @returns {string}
   */
  function extractHostname(url) {
    if (!url || typeof url !== "string") return "";
    try {
      return new URL(url).hostname || "";
    } catch {
      return "";
    }
  }

  /**
   * Set the extension action badge for a specific tab.
   * @param {number} tabId
   * @param {string} text
   * @param {string} [color]
   * @returns {Promise<void>}
   */
  async function setBadge(tabId, text, color) {
    if (!chromeApi?.action) return;
    try {
      await chromeApi.action.setBadgeText({ tabId, text });
      if (text && color) {
        await chromeApi.action.setBadgeBackgroundColor({ tabId, color });
        if (typeof chromeApi.action.setBadgeTextColor === "function") {
          await chromeApi.action.setBadgeTextColor({ tabId, color: "#ffffff" });
        }
      }
    } catch {
      // Tab may have closed before the badge update completed.
    }
  }

  /**
   * Compute and apply the badge state (ON / off) for a tab.
   * @param {number} tabId
   * @param {string | undefined} url
   * @returns {Promise<void>}
   */
  async function updateBadgeForTab(tabId, url) {
    if (typeof tabId !== "number" || tabId < 0) return;
    if (!isSupportedUrl(url)) {
      await setBadge(tabId, "");
      return;
    }

    const hostname = extractHostname(url);
    const profile = await storage.resolveForHostname(hostname);

    if (profile.enabled) {
      await setBadge(tabId, "ON", BADGE_COLORS.ON);
    } else {
      await setBadge(tabId, "");
    }
  }

  /**
   * Refresh the badge on the currently active tab in the last focused window.
   * @returns {Promise<void>}
   */
  async function updateActiveTabBadge() {
    if (!chromeApi?.tabs) return;
    try {
      const tabs = await chromeApi.tabs.query({
        active: true,
        lastFocusedWindow: true
      });
      const activeTab = tabs?.[0];
      if (activeTab && typeof activeTab.id === "number") {
        await updateBadgeForTab(activeTab.id, activeTab.url);
      }
    } catch {
      // Ignore transient window/tab query errors.
    }
  }

  if (chromeApi?.runtime) {
    chromeApi.runtime.onInstalled.addListener(async (/** @type {{ reason?: string }} */ details) => {
      try {
        const state = await storage.getState();
        await chromeApi.storage.local.set({
          [storage.STORAGE_KEYS.VERSION]: state.version,
          [storage.STORAGE_KEYS.GLOBAL]: state.global,
          [storage.STORAGE_KEYS.SITES]: state.sites
        });
        await chromeApi.storage.local.remove(storage.STORAGE_KEYS.LEGACY_TAB_HUSH);
        // People updating from 1.0 already chose their settings: skip the
        // first-run preset picker for them.
        if (details?.reason === "update") {
          await storage.setOnboarded();
        }
        await updateActiveTabBadge();
      } catch {
        // Ignore initialization errors.
      }
    });

    chromeApi.runtime.onMessage.addListener(
      /**
       * @param {any} message
       * @param {any} sender
       * @param {(response?: any) => void} sendResponse
       */
      (message, sender, sendResponse) => {
        if (!message || typeof message.type !== "string") {
          return false;
        }

        if (message.type === "MUFFLE_UPDATE_BADGE") {
          const targetTabId =
            typeof message.tabId === "number" ? message.tabId : sender?.tab?.id;
          if (typeof targetTabId === "number") {
            chromeApi.tabs
              .get(targetTabId)
              .then((tab) => updateBadgeForTab(targetTabId, tab?.url))
              .then(() => sendResponse({ ok: true }))
              .catch(() => sendResponse({ ok: false }));
          } else {
            updateActiveTabBadge()
              .then(() => sendResponse({ ok: true }))
              .catch(() => sendResponse({ ok: false }));
          }
          return true;
        }

        return false;
      }
    );
  }

  /**
   * The active tab in the last focused window.
   * @returns {Promise<any>}
   */
  async function getActiveTab() {
    const tabs = await chromeApi.tabs.query({ active: true, lastFocusedWindow: true });
    return tabs?.[0] || null;
  }

  /**
   * Show a short confirmation inside the page (top frame only).
   * @param {number} tabId
   * @param {string} text
   */
  function toastInTab(tabId, text) {
    chromeApi.tabs.sendMessage(tabId, { type: "MUFFLE_TOAST", text }, { frameId: 0 }).catch(() => {});
  }

  /**
   * Keyboard shortcut: turn Muffle on or off for the current site.
   * If Muffle is off everywhere, the shortcut turns it back on.
   * @param {any} tab
   * @returns {Promise<void>}
   */
  async function toggleSite(tab) {
    if (!tab || typeof tab.id !== "number" || !isSupportedUrl(tab.url)) return;
    const host = extractHostname(tab.url);
    const state = await storage.getState();

    if (!state.global.enabled) {
      await storage.setGlobalProfile({ enabled: true });
      if (host && state.sites[host] === "off") await storage.removeSiteOverride(host);
      toastInTab(tab.id, "Muffle is on.");
    } else if (!host) {
      return;
    } else if (state.sites[host] === "off") {
      await storage.removeSiteOverride(host);
      toastInTab(tab.id, `Muffle is on for ${host}.`);
    } else {
      await storage.setSiteOverride(host, "off");
      toastInTab(tab.id, `Muffle is off for ${host}.`);
    }
    await updateBadgeForTab(tab.id, tab.url);
  }

  if (chromeApi?.commands?.onCommand) {
    chromeApi.commands.onCommand.addListener(
      /**
       * @param {string} command
       * @param {any} [tab]
       */
      async (command, tab) => {
        try {
          const target = tab && typeof tab.id === "number" ? tab : await getActiveTab();
          if (command === "toggle-site") {
            await toggleSite(target);
          } else if (command === "hide-element" && target && isSupportedUrl(target.url)) {
            await chromeApi.tabs.sendMessage(target.id, { type: "MUFFLE_START_PICKER" }, { frameId: 0 });
          }
        } catch {
          // The page may not have Muffle's content script (e.g. a store page).
        }
      }
    );
  }

  if (chromeApi?.tabs) {
    chromeApi.tabs.onActivated.addListener(
      /** @param {{ tabId: number }} activeInfo */
      ({ tabId }) => {
        chromeApi.tabs
          .get(tabId)
          .then((tab) => updateBadgeForTab(tabId, tab?.url))
          .catch(() => {});
      }
    );

    chromeApi.tabs.onUpdated.addListener(
      /**
       * @param {number} tabId
       * @param {{ status?: string, url?: string }} changeInfo
       * @param {{ url?: string }} tab
       */
      (tabId, changeInfo, tab) => {
        if (changeInfo.status === "loading" || changeInfo.url) {
          updateBadgeForTab(tabId, changeInfo.url || tab?.url);
        }
      }
    );
  }

  if (chromeApi?.storage?.onChanged) {
    chromeApi.storage.onChanged.addListener(() => {
      updateActiveTabBadge();
    });
  }
})();
