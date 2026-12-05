/**
 * Muffle chrome.storage.local wrapper and per-hostname overrides.
 */
(() => {
  /** @typedef {Record<string, any>} MuffleProfile */
  /** @typedef {"off" | Record<string, unknown>} SiteOverride */

  const STORAGE_KEYS = Object.freeze({
    VERSION: "muffle_version",
    GLOBAL: "muffle_global",
    SITES: "muffle_sites",
    /** Per-hostname CSS selectors the user hid with the element picker. */
    HIDDEN: "muffle_hidden",
    /** Set once the user has picked a comfort preset on first run. */
    ONBOARDED: "muffle_onboarded",
    /** Legacy key from the removed Instant Hush feature; cleared on install/update. */
    LEGACY_TAB_HUSH: "muffle_tab_hush"
  });

  /** @type {any} */
  let customStorageArea = null;

  /**
   * Return the active storage area (chrome.storage.local or test mock).
   * @returns {any}
   */
  function getStorageArea() {
    if (customStorageArea) {
      return customStorageArea;
    }
    const chromeApi = /** @type {any} */ (globalThis).chrome;
    if (!chromeApi?.storage?.local) {
      throw new Error("chrome.storage.local is unavailable in this context.");
    }
    return chromeApi.storage.local;
  }

  /**
   * Override the storage area for unit testing.
   * @param {any} area
   */
  function _setStorageArea(area) {
    customStorageArea = area || null;
  }

  /**
   * Access MuffleDefaults from globalThis.
   * @returns {any}
   */
  function getDefaults() {
    const defaults = /** @type {any} */ (globalThis).MuffleDefaults;
    if (!defaults) {
      throw new Error("MuffleDefaults must be loaded before MuffleStorage.");
    }
    return defaults;
  }

  /**
   * Normalize a hostname for consistent per-site lookup.
   * Returns empty string for invalid/empty hostnames.
   * @param {string} hostname
   * @returns {string}
   */
  function normalizeHostname(hostname) {
    if (typeof hostname !== "string") {
      return "";
    }
    return hostname.trim().toLowerCase().replace(/\.+$/, "");
  }

  /**
   * Whether Muffle can run on a tab URL (http, https or file), and its
   * normalized hostname for per-site lookups.
   * @param {string | undefined} url
   * @returns {{ supported: boolean, hostname: string }}
   */
  function parseTabUrl(url) {
    if (!url || typeof url !== "string") return { supported: false, hostname: "" };
    try {
      const parsed = new URL(url);
      const supported =
        parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "file:";
      return { supported, hostname: normalizeHostname(parsed.hostname) };
    } catch {
      return { supported: false, hostname: "" };
    }
  }

  /**
   * Sanitize a partial site override object, keeping only recognized fields.
   * @param {unknown} raw
   * @returns {Record<string, unknown> | null}
   */
  function sanitizePartialOverride(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const defaults = getDefaults();
    const src = /** @type {Record<string, unknown>} */ (raw);
    /** @type {Record<string, unknown>} */
    const out = {};

    for (const key of defaults.BOOLEAN_KEYS) {
      if (typeof src[key] === "boolean") out[key] = src[key];
    }

    if (src.softenVisuals && typeof src.softenVisuals === "object" && !Array.isArray(src.softenVisuals)) {
      const sv = /** @type {Record<string, unknown>} */ (src.softenVisuals);
      /** @type {Record<string, unknown>} */
      const nextSv = {};
      if (typeof sv.enabled === "boolean") nextSv.enabled = sv.enabled;
      if (typeof sv.saturation === "number" && Number.isFinite(sv.saturation)) {
        nextSv.saturation = defaults.clampNumber(sv.saturation, 0, 100, 70);
      }
      if (typeof sv.brightness === "number" && Number.isFinite(sv.brightness)) {
        nextSv.brightness = defaults.clampNumber(sv.brightness, 50, 110, 94);
      }
      if (typeof sv.warmth === "number" && Number.isFinite(sv.warmth)) {
        nextSv.warmth = defaults.clampNumber(sv.warmth, 0, 100, 15);
      }
      if (Object.keys(nextSv).length > 0) {
        out.softenVisuals = nextSv;
      }
    }

    return out;
  }

  /**
   * Normalize a map of site overrides.
   * @param {unknown} rawSites
   * @returns {Record<string, "off" | Record<string, unknown>>}
   */
  function normalizeSitesMap(rawSites) {
    /** @type {Record<string, "off" | Record<string, unknown>>} */
    const result = {};
    if (!rawSites || typeof rawSites !== "object" || Array.isArray(rawSites)) {
      return result;
    }
    for (const [rawHost, value] of Object.entries(rawSites)) {
      const host = normalizeHostname(rawHost);
      if (!host) continue;
      if (value === "off") {
        result[host] = "off";
      } else {
        const sanitized = sanitizePartialOverride(value);
        if (sanitized && Object.keys(sanitized).length > 0) {
          result[host] = sanitized;
        }
      }
    }
    return result;
  }

  /**
   * Read the full persisted settings state (global profile + per-site overrides).
   * @returns {Promise<{ version: number, global: MuffleProfile, sites: Record<string, "off" | Record<string, unknown>> }>}
   */
  async function getState() {
    const defaults = getDefaults();
    const area = getStorageArea();
    const raw = await area.get([
      STORAGE_KEYS.VERSION,
      STORAGE_KEYS.GLOBAL,
      STORAGE_KEYS.SITES
    ]);

    return {
      version:
        typeof raw[STORAGE_KEYS.VERSION] === "number"
          ? raw[STORAGE_KEYS.VERSION]
          : defaults.VERSION,
      global: defaults.normalizeProfile(raw[STORAGE_KEYS.GLOBAL], defaults.DEFAULT_PROFILE),
      sites: normalizeSitesMap(raw[STORAGE_KEYS.SITES])
    };
  }

  /**
   * Read the global profile.
   * @returns {Promise<MuffleProfile>}
   */
  async function getGlobalProfile() {
    const state = await getState();
    return state.global;
  }

  /**
   * Update and persist the global profile (accepts full or partial profile).
   * @param {Record<string, unknown>} patch
   * @returns {Promise<MuffleProfile>}
   */
  async function setGlobalProfile(patch) {
    const defaults = getDefaults();
    const current = await getGlobalProfile();
    const next = defaults.normalizeProfile(patch, current);
    const area = getStorageArea();
    await area.set({
      [STORAGE_KEYS.VERSION]: defaults.VERSION,
      [STORAGE_KEYS.GLOBAL]: next
    });
    return next;
  }

  /**
   * Reset the global profile back to factory defaults.
   * @returns {Promise<MuffleProfile>}
   */
  async function resetGlobalProfile() {
    const defaults = getDefaults();
    const fresh = defaults.cloneProfile(defaults.DEFAULT_PROFILE);
    const area = getStorageArea();
    await area.set({
      [STORAGE_KEYS.VERSION]: defaults.VERSION,
      [STORAGE_KEYS.GLOBAL]: fresh
    });
    return fresh;
  }

  /**
   * Get the override for a specific hostname, or null if none.
   * @param {string} hostname
   * @returns {Promise<"off" | Record<string, unknown> | null>}
   */
  async function getSiteOverride(hostname) {
    const host = normalizeHostname(hostname);
    if (!host) return null;
    const state = await getState();
    return state.sites[host] ?? null;
  }

  /**
   * Set or clear a per-hostname override. Pass null to remove the override.
   * @param {string} hostname
   * @param {"off" | Record<string, unknown> | null} override
   * @returns {Promise<Record<string, "off" | Record<string, unknown>>>}
   */
  async function setSiteOverride(hostname, override) {
    const host = normalizeHostname(hostname);
    if (!host) {
      throw new Error("Cannot set site override for empty hostname.");
    }
    const defaults = getDefaults();
    const state = await getState();
    const nextSites = { ...state.sites };

    if (override === null || override === undefined) {
      delete nextSites[host];
    } else if (override === "off") {
      nextSites[host] = "off";
    } else {
      const sanitized = sanitizePartialOverride(override);
      if (!sanitized || Object.keys(sanitized).length === 0) {
        delete nextSites[host];
      } else {
        const existing =
          nextSites[host] && typeof nextSites[host] === "object"
            ? nextSites[host]
            : {};
        nextSites[host] = {
          ...existing,
          ...sanitized,
          ...(existing.softenVisuals || sanitized.softenVisuals
            ? {
                softenVisuals: {
                  ...(/** @type {Record<string, unknown>} */ (existing.softenVisuals || {})),
                  ...(/** @type {Record<string, unknown>} */ (sanitized.softenVisuals || {}))
                }
              }
            : {})
        };
      }
    }

    const area = getStorageArea();
    await area.set({
      [STORAGE_KEYS.VERSION]: defaults.VERSION,
      [STORAGE_KEYS.SITES]: nextSites
    });
    return nextSites;
  }

  /**
   * Remove a per-hostname override.
   * @param {string} hostname
   * @returns {Promise<Record<string, "off" | Record<string, unknown>>>}
   */
  async function removeSiteOverride(hostname) {
    return setSiteOverride(hostname, null);
  }

  /**
   * Resolve the effective MuffleProfile for a hostname.
   * @param {string} hostname
   * @returns {Promise<MuffleProfile>}
   */
  async function resolveForHostname(hostname) {
    const defaults = getDefaults();
    const state = await getState();
    const host = normalizeHostname(hostname);
    const override = host ? state.sites[host] ?? null : null;
    return defaults.resolveProfile(state.global, override);
  }

  /** Maximum selectors remembered per site, so storage stays small. */
  const MAX_HIDDEN_PER_SITE = 200;

  /**
   * Read the selectors the user has hidden on a hostname.
   * @param {string} hostname
   * @returns {Promise<string[]>}
   */
  async function getHiddenSelectors(hostname) {
    const host = normalizeHostname(hostname);
    if (!host) return [];
    const raw = await getStorageArea().get(STORAGE_KEYS.HIDDEN);
    const map = raw[STORAGE_KEYS.HIDDEN];
    const list = map && typeof map === "object" ? map[host] : null;
    return Array.isArray(list) ? list.filter((s) => typeof s === "string" && s.length > 0) : [];
  }

  /**
   * Replace the hidden-selector list for a hostname. An empty list removes it.
   * @param {string} hostname
   * @param {string[]} selectors
   * @returns {Promise<string[]>}
   */
  async function setHiddenSelectors(hostname, selectors) {
    const host = normalizeHostname(hostname);
    if (!host) throw new Error("Cannot hide elements for empty hostname.");
    const area = getStorageArea();
    const raw = await area.get(STORAGE_KEYS.HIDDEN);
    const map =
      raw[STORAGE_KEYS.HIDDEN] && typeof raw[STORAGE_KEYS.HIDDEN] === "object"
        ? { ...raw[STORAGE_KEYS.HIDDEN] }
        : {};
    const clean = [...new Set(selectors.filter((s) => typeof s === "string" && s.trim()))]
      .map((s) => s.trim())
      .slice(-MAX_HIDDEN_PER_SITE);
    if (clean.length === 0) {
      delete map[host];
    } else {
      map[host] = clean;
    }
    await area.set({ [STORAGE_KEYS.HIDDEN]: map });
    return clean;
  }

  /**
   * Remember one more hidden selector for a hostname.
   * @param {string} hostname
   * @param {string} selector
   * @returns {Promise<string[]>}
   */
  async function addHiddenSelector(hostname, selector) {
    const current = await getHiddenSelectors(hostname);
    return setHiddenSelectors(hostname, [...current, selector]);
  }

  /**
   * Forget one hidden selector (used by Undo).
   * @param {string} hostname
   * @param {string} selector
   * @returns {Promise<string[]>}
   */
  async function removeHiddenSelector(hostname, selector) {
    const current = await getHiddenSelectors(hostname);
    return setHiddenSelectors(
      hostname,
      current.filter((s) => s !== selector)
    );
  }

  /**
   * Whether the first-run preset picker has been completed.
   * @returns {Promise<boolean>}
   */
  async function isOnboarded() {
    const raw = await getStorageArea().get(STORAGE_KEYS.ONBOARDED);
    return raw[STORAGE_KEYS.ONBOARDED] === true;
  }

  /**
   * Mark first-run setup as done.
   * @returns {Promise<void>}
   */
  async function setOnboarded() {
    await getStorageArea().set({ [STORAGE_KEYS.ONBOARDED]: true });
  }

  /** @type {any} */ (globalThis).MuffleStorage = {
    STORAGE_KEYS,
    normalizeHostname,
    parseTabUrl,
    getState,
    getGlobalProfile,
    setGlobalProfile,
    resetGlobalProfile,
    getSiteOverride,
    setSiteOverride,
    removeSiteOverride,
    resolveForHostname,
    getHiddenSelectors,
    setHiddenSelectors,
    addHiddenSelector,
    removeHiddenSelector,
    isOnboarded,
    setOnboarded,
    _setStorageArea
  };
})();
