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
   * @property {boolean} freezeMotion - CSS/JS animation, GIFs, autoplay video, parallax, carousels
   * @property {boolean} silenceAudio - Sound that starts without a click
   * @property {SoftenVisualsConfig} softenVisuals
   * @property {boolean} quietImages - Dim large images until hovered
   * @property {boolean} calmTypography - ALL-CAPS headings and blinking badges
   * @property {boolean} easyReading - Plain font with roomier spacing
   * @property {boolean} clearClutter - Sticky bars, chat bubbles, pop-ups, prompts
   * @property {boolean} quietAds - Fade and desaturate ads
   */

  /**
   * Per-hostname override: either "off" to bypass Muffle or a partial profile.
   * @typedef {"off" | Partial<Omit<MuffleProfile, "softenVisuals">> & {
   *   softenVisuals?: Partial<SoftenVisualsConfig>
   * }} SiteOverride
   */

  const VERSION = 1;

  /** Boolean feature keys, in display order. `enabled` is the master switch. */
  const FEATURE_KEYS = Object.freeze([
    "freezeMotion",
    "silenceAudio",
    "quietImages",
    "calmTypography",
    "easyReading",
    "clearClutter",
    "quietAds"
  ]);

  /** Every boolean key a profile or site override may carry. */
  const BOOLEAN_KEYS = Object.freeze(["enabled", ...FEATURE_KEYS]);

  /**
   * Build a frozen profile.
   * @param {Omit<MuffleProfile, "enabled" | "softenVisuals"> & { softenVisuals: SoftenVisualsConfig }} spec
   * @returns {Readonly<MuffleProfile>}
   */
  function makeProfile(spec) {
    return Object.freeze({
      enabled: true,
      ...spec,
      softenVisuals: Object.freeze({ ...spec.softenVisuals })
    });
  }

  /**
   * Comfort presets, one per audience the research identified.
   * `calm` doubles as the factory default.
   */
  const PRESETS = Object.freeze({
    calm: makeProfile({
      freezeMotion: true,
      silenceAudio: true,
      softenVisuals: { enabled: true, saturation: 70, brightness: 94, warmth: 15 },
      quietImages: false,
      calmTypography: true,
      easyReading: false,
      clearClutter: true,
      quietAds: true
    }),
    light: makeProfile({
      freezeMotion: true,
      silenceAudio: true,
      softenVisuals: { enabled: true, saturation: 55, brightness: 82, warmth: 35 },
      quietImages: true,
      calmTypography: true,
      easyReading: false,
      clearClutter: true,
      quietAds: true
    }),
    motion: makeProfile({
      freezeMotion: true,
      silenceAudio: true,
      softenVisuals: { enabled: false, saturation: 100, brightness: 100, warmth: 0 },
      quietImages: false,
      calmTypography: false,
      easyReading: false,
      clearClutter: true,
      quietAds: true
    }),
    focus: makeProfile({
      freezeMotion: true,
      silenceAudio: true,
      softenVisuals: { enabled: false, saturation: 100, brightness: 100, warmth: 0 },
      quietImages: false,
      calmTypography: true,
      easyReading: true,
      clearClutter: true,
      quietAds: true
    })
  });

  /** Display metadata for presets, in display order. */
  const PRESET_INFO = Object.freeze([
    Object.freeze({ id: "calm", title: "Muffle everything", sub: "Quiets motion, colour, sound and clutter" }),
    Object.freeze({ id: "light", title: "Light sensitive", sub: "Dimmer, warmer, softer images" }),
    Object.freeze({ id: "motion", title: "Motion sensitive", sub: "Stops parallax, carousels and animation" }),
    Object.freeze({ id: "focus", title: "Focus", sub: "Fewer distractions, easier reading" })
  ]);

  /** @type {Readonly<MuffleProfile>} */
  const DEFAULT_PROFILE = PRESETS.calm;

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
    /** @type {any} */
    const out = {};
    for (const key of BOOLEAN_KEYS) {
      out[key] = Boolean(/** @type {any} */ (profile)[key]);
    }
    out.softenVisuals = {
      enabled: Boolean(profile.softenVisuals.enabled),
      saturation: profile.softenVisuals.saturation,
      brightness: profile.softenVisuals.brightness,
      warmth: profile.softenVisuals.warmth
    };
    return out;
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

    /** @type {any} */
    const out = {};
    for (const key of BOOLEAN_KEYS) {
      out[key] = typeof obj[key] === "boolean" ? obj[key] : /** @type {any} */ (base)[key];
    }
    out.softenVisuals = {
      enabled:
        typeof visuals.enabled === "boolean" ? visuals.enabled : base.softenVisuals.enabled,
      saturation: clampNumber(visuals.saturation, 0, 100, base.softenVisuals.saturation),
      brightness: clampNumber(visuals.brightness, 50, 110, base.softenVisuals.brightness),
      warmth: clampNumber(visuals.warmth, 0, 100, base.softenVisuals.warmth)
    };
    return out;
  }

  /**
   * Resolve the effective MuffleProfile from global settings and a site override.
   * @param {MuffleProfile} globalProfile
   * @param {SiteOverride | null | undefined} siteOverride
   * @returns {MuffleProfile}
   */
  function resolveProfile(globalProfile, siteOverride) {
    const base = normalizeProfile(globalProfile, DEFAULT_PROFILE);

    if (siteOverride === "off") {
      return {
        ...base,
        enabled: false
      };
    }

    if (!siteOverride) {
      return base;
    }

    // The global switch is the master: custom site rules can't turn Muffle
    // back on when it's off everywhere.
    const site = normalizeProfile(siteOverride, base);
    return { ...site, enabled: base.enabled && site.enabled };
  }

  /**
   * Return the id of the preset a profile matches exactly, or null if tuned.
   * The master `enabled` flag is ignored; slider values only count when
   * softening is on.
   * @param {unknown} profile
   * @returns {string | null}
   */
  function matchPreset(profile) {
    const p = normalizeProfile(profile);
    for (const info of PRESET_INFO) {
      const preset = /** @type {any} */ (PRESETS)[info.id];
      const featuresMatch = FEATURE_KEYS.every(
        (key) => /** @type {any} */ (p)[key] === preset[key]
      );
      if (!featuresMatch) continue;
      if (p.softenVisuals.enabled !== preset.softenVisuals.enabled) continue;
      if (
        preset.softenVisuals.enabled &&
        (p.softenVisuals.saturation !== preset.softenVisuals.saturation ||
          p.softenVisuals.brightness !== preset.softenVisuals.brightness ||
          p.softenVisuals.warmth !== preset.softenVisuals.warmth)
      ) {
        continue;
      }
      return info.id;
    }
    return null;
  }

  /**
   * A patch that applies a preset's features while keeping `enabled` as-is.
   * @param {string} id
   * @returns {Record<string, unknown> | null}
   */
  function presetPatch(id) {
    const preset = /** @type {any} */ (PRESETS)[id];
    if (!preset) return null;
    const { enabled: _enabled, ...rest } = cloneProfile(preset);
    return rest;
  }

  // ---------- Content-script helpers ----------

  /**
   * True while the user has just clicked, tapped or pressed a key.
   * @returns {boolean}
   */
  function hasUserGesture() {
    const activation = /** @type {any} */ (globalThis.navigator)?.userActivation;
    return Boolean(activation?.isActive);
  }

  /**
   * Forget nodes the page has removed, so calmed-element lists don't grow
   * forever on long-lived pages. Works on a Set of nodes or a Map keyed by node.
   * @param {Set<any> | Map<any, any>} collection
   * @param {(node: any, value: any) => void} [onDrop] - clean-up for a dropped entry
   */
  function dropDisconnected(collection, onDrop) {
    for (const [node, value] of collection.entries()) {
      if (node && node.isConnected === false) {
        collection.delete(node);
        onDrop?.(node, value);
      }
    }
  }

  /** @type {any} */ (globalThis).MuffleDefaults = {
    VERSION,
    FEATURE_KEYS,
    BOOLEAN_KEYS,
    PRESETS,
    PRESET_INFO,
    DEFAULT_PROFILE,
    clampNumber,
    cloneProfile,
    normalizeProfile,
    resolveProfile,
    matchPreset,
    presetPatch,
    hasUserGesture,
    dropDisconnected
  };
})();
