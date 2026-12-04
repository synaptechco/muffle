/**
 * Muffle shared defaults, schema types, and presets.
 * Zero dependencies; safe for service worker, content scripts, and popup.
 */
(() => {
  /**
   * Visual softening configuration.
   * @typedef {Object} SoftenVisualsConfig
   * @property {boolean} enabled
   * @property {number} saturation - Percentage 0..100 (100 = normal)
   * @property {number} brightness - Percentage 50..110 (100 = normal)
   * @property {number} warmth - Percentage 0..100 (0 = neutral)
   */

  /**
   * Complete Muffle calming profile.
   * @typedef {Object} MuffleProfile
   * @property {boolean} enabled
   * @property {boolean} hushMax
   * @property {boolean} freezeMotion
   * @property {SoftenVisualsConfig} softenVisuals
   * @property {boolean} calmTypography
   * @property {boolean} clearClutter
   */

  /**
   * Per-hostname override: either "off" to bypass Muffle or a partial profile.
   * @typedef {"off" | {
   *   enabled?: boolean,
   *   hushMax?: boolean,
   *   freezeMotion?: boolean,
   *   softenVisuals?: Partial<SoftenVisualsConfig>,
   *   calmTypography?: boolean,
   *   clearClutter?: boolean
   * }} SiteOverride
   */

  const VERSION = 1;

  /** @type {Readonly<MuffleProfile>} */
  const DEFAULT_PROFILE = Object.freeze({
    enabled: true,
    hushMax: false,
    freezeMotion: true,
    softenVisuals: Object.freeze({
      enabled: true,
      saturation: 70,
      brightness: 94,
      warmth: 15
    }),
    calmTypography: true,
    clearClutter: true
  });

  /** @type {Readonly<MuffleProfile>} */
  const HUSH_MAX_PROFILE = Object.freeze({
    enabled: true,
    hushMax: true,
    freezeMotion: true,
    softenVisuals: Object.freeze({
      enabled: true,
      saturation: 35,
      brightness: 84,
      warmth: 30
    }),
    calmTypography: true,
    clearClutter: true
  });

  /** @type {Readonly<{ default: Readonly<MuffleProfile>, hushMax: Readonly<MuffleProfile> }>} */
  const PRESETS = Object.freeze({
    default: DEFAULT_PROFILE,
    hushMax: HUSH_MAX_PROFILE
  });

  /**
   * Clamp a numeric value to [min, max], returning fallback if non-finite.
   * @param {unknown} value
   * @param {number} min
   * @param {number} max
   * @param {number} fallback
   * @returns {number}
   */
  function clampNumber(value, min, max, fallback) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, Math.round(value)));
  }

  /**
   * Deep-clone a MuffleProfile.
   * @param {MuffleProfile} profile
   * @returns {MuffleProfile}
   */
  function cloneProfile(profile) {
    return {
      enabled: Boolean(profile.enabled),
      hushMax: Boolean(profile.hushMax),
      freezeMotion: Boolean(profile.freezeMotion),
      softenVisuals: {
        enabled: Boolean(profile.softenVisuals.enabled),
        saturation: profile.softenVisuals.saturation,
        brightness: profile.softenVisuals.brightness,
        warmth: profile.softenVisuals.warmth
      },
      calmTypography: Boolean(profile.calmTypography),
      clearClutter: Boolean(profile.clearClutter)
    };
  }

  /**
   * Normalize and validate a partial or unknown profile object against a fallback.
   * @param {unknown} input
   * @param {MuffleProfile} [fallback]
   * @returns {MuffleProfile}
   */
  function normalizeProfile(input, fallback = DEFAULT_PROFILE) {
    const base = cloneProfile(fallback);
    if (!input || typeof input !== "object") {
      return base;
    }
    const obj = /** @type {Record<string, unknown>} */ (input);
    const visuals =
      obj.softenVisuals && typeof obj.softenVisuals === "object"
        ? /** @type {Record<string, unknown>} */ (obj.softenVisuals)
        : {};

    return {
      enabled: typeof obj.enabled === "boolean" ? obj.enabled : base.enabled,
      hushMax: typeof obj.hushMax === "boolean" ? obj.hushMax : base.hushMax,
      freezeMotion:
        typeof obj.freezeMotion === "boolean" ? obj.freezeMotion : base.freezeMotion,
      softenVisuals: {
        enabled:
          typeof visuals.enabled === "boolean"
            ? visuals.enabled
            : base.softenVisuals.enabled,
        saturation: clampNumber(
          visuals.saturation,
          0,
          100,
          base.softenVisuals.saturation
        ),
        brightness: clampNumber(
          visuals.brightness,
          50,
          110,
          base.softenVisuals.brightness
        ),
        warmth: clampNumber(
          visuals.warmth,
          0,
          100,
          base.softenVisuals.warmth
        )
      },
      calmTypography:
        typeof obj.calmTypography === "boolean"
          ? obj.calmTypography
          : base.calmTypography,
      clearClutter:
        typeof obj.clearClutter === "boolean" ? obj.clearClutter : base.clearClutter
    };
  }

  /**
   * Resolve the effective MuffleProfile from global settings, site override, and tab Hush state.
   * @param {MuffleProfile} globalProfile
   * @param {SiteOverride | null | undefined} siteOverride
   * @param {boolean} [tabHush]
   * @returns {MuffleProfile}
   */
  function resolveProfile(globalProfile, siteOverride, tabHush = false) {
    if (tabHush) {
      return cloneProfile(HUSH_MAX_PROFILE);
    }

    const base = normalizeProfile(globalProfile, DEFAULT_PROFILE);

    if (siteOverride === "off") {
      return {
        ...base,
        enabled: false,
        hushMax: false
      };
    }

    const merged = siteOverride ? normalizeProfile(siteOverride, base) : base;

    if (merged.hushMax && merged.enabled) {
      return cloneProfile(HUSH_MAX_PROFILE);
    }

    return merged;
  }

  /** @type {any} */ (globalThis).MuffleDefaults = {
    VERSION,
    PRESETS,
    DEFAULT_PROFILE,
    HUSH_MAX_PROFILE,
    clampNumber,
    cloneProfile,
    normalizeProfile,
    resolveProfile
  };
})();
