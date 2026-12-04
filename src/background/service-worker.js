/**
 * Muffle background service worker (MV3).
 * Handles Alt+Shift+H (toggle-hush), per-tab Hush state, and extension badge updates.
 */
(() => {
  const g = /** @type {any} */ (globalThis);
  if (typeof g.importScripts === "function") {
    g.importScripts("../shared/defaults.js", "../shared/storage.js");
  }

  const chromeApi = /** @type {any} */ (globalThis).chrome;
  const storage = /** @type {any} */ (globalThis).MuffleStorage;

  const BADGE_COLORS = Object.freeze({
    ON: "#3d7a68",
    HUSH: "#4a6fa5"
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
   * Compute and apply the badge state (ON / HUSH / off) for a tab.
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
    const tabHush = await storage.getTabHush(tabId);
    const profile = await storage.resolveForHostname(hostname, tabHush);

    if (profile.hushMax) {
      await setBadge(tabId, "HUSH", BADGE_COLORS.HUSH);
    } else if (profile.enabled) {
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

  /**
   * Toggle Instant Hush on the currently active tab and notify its content scripts.
   * @returns {Promise<void>}
   */
  async function handleToggleHushCommand() {
    if (!chromeApi?.tabs) return;
    const tabs = await chromeApi.tabs.query({
      active: true,
      currentWindow: true
    });
    const tab = tabs?.[0];
    if (!tab || typeof tab.id !== "number") return;

    const currentHush = await storage.getTabHush(tab.id);
    const nextHush = !currentHush;
    await storage.setTabHush(tab.id, nextHush);
    await updateBadgeForTab(tab.id, tab.url);

    try {
      await chromeApi.tabs.sendMessage(tab.id, {
        type: "MUFFLE_SET_TAB_HUSH",
        hushMax: nextHush
      });
    } catch {
      // Content script may not be present on restricted pages (e.g. chrome://).
    }
  }

  if (chromeApi?.runtime) {
    chromeApi.runtime.onInstalled.addListener(async () => {
      try {
        const state = await storage.getState();
        await chromeApi.storage.local.set({
          [storage.STORAGE_KEYS.VERSION]: state.version,
          [storage.STORAGE_KEYS.GLOBAL]: state.global,
          [storage.STORAGE_KEYS.SITES]: state.sites
        });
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

        if (message.type === "MUFFLE_GET_TAB_HUSH") {
          const tabId = sender?.tab?.id;
          if (typeof tabId !== "number") {
            sendResponse({ hushMax: false });
            return false;
          }
          storage
            .getTabHush(tabId)
            .then((hushMax) => {
              if (sender.frameId === 0) {
                updateBadgeForTab(tabId, sender.tab.url);
              }
              sendResponse({ hushMax: Boolean(hushMax) });
            })
            .catch(() => sendResponse({ hushMax: false }));
          return true;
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

  if (chromeApi?.commands?.onCommand) {
    chromeApi.commands.onCommand.addListener(
      /** @param {string} command */
      (command) => {
        if (command === "toggle-hush") {
          handleToggleHushCommand();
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

    chromeApi.tabs.onRemoved.addListener(
      /** @param {number} tabId */
      (tabId) => {
        storage.clearTabHush(tabId).catch(() => {});
      }
    );
  }

  if (chromeApi?.storage?.onChanged) {
    chromeApi.storage.onChanged.addListener(() => {
      updateActiveTabBadge();
    });
  }
})();
