// @ts-nocheck
const test = require("node:test");
const assert = require("node:assert/strict");

require("../src/shared/defaults.js");
require("../src/shared/storage.js");

const MuffleDefaults = /** @type {any} */ (globalThis).MuffleDefaults;
const MuffleStorage = /** @type {any} */ (globalThis).MuffleStorage;

/**
 * Create an in-memory chrome.storage.local mock.
 * @returns {any}
 */
function createMemoryStorage() {
  /** @type {Record<string, any>} */
  const store = {};
  return {
    async get(keys) {
      if (keys === undefined || keys === null) {
        return { ...store };
      }
      const list = Array.isArray(keys) ? keys : [keys];
      /** @type {Record<string, any>} */
      const out = {};
      for (const k of list) {
        if (Object.prototype.hasOwnProperty.call(store, k)) {
          out[k] = structuredClone(store[k]);
        }
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        store[k] = structuredClone(v);
      }
    },
    _dump() {
      return store;
    }
  };
}

test("MuffleDefaults: presets and normalizeProfile clamping", () => {
  assert.equal(MuffleDefaults.VERSION, 1);
  assert.equal(MuffleDefaults.DEFAULT_PROFILE.enabled, true);
  assert.equal("hushMax" in MuffleDefaults.DEFAULT_PROFILE, false);

  const clamped = MuffleDefaults.normalizeProfile({
    enabled: true,
    softenVisuals: {
      saturation: 250,
      brightness: 10,
      warmth: -5
    }
  });
  assert.equal(clamped.softenVisuals.saturation, 100);
  assert.equal(clamped.softenVisuals.brightness, 50);
  assert.equal(clamped.softenVisuals.warmth, 0);
});

test("MuffleDefaults: resolveProfile handles off bypass and partial merge", () => {
  const globalProfile = MuffleDefaults.DEFAULT_PROFILE;

  const bypassed = MuffleDefaults.resolveProfile(globalProfile, "off");
  assert.equal(bypassed.enabled, false);

  // Legacy hushMax flags in stored data are ignored.
  const legacy = MuffleDefaults.resolveProfile(globalProfile, { hushMax: true });
  assert.equal("hushMax" in legacy, false);
  assert.equal(legacy.softenVisuals.saturation, globalProfile.softenVisuals.saturation);

  const partial = MuffleDefaults.resolveProfile(
    globalProfile,
    { freezeMotion: false, softenVisuals: { saturation: 45 } }
  );
  assert.equal(partial.enabled, true);
  assert.equal(partial.freezeMotion, false);
  assert.equal(partial.softenVisuals.saturation, 45);
  assert.equal(
    partial.softenVisuals.brightness,
    globalProfile.softenVisuals.brightness
  );
});

test("MuffleDefaults: global enabled is a master switch over custom sites", () => {
  const globalOff = { ...MuffleDefaults.DEFAULT_PROFILE, enabled: false };
  const custom = MuffleDefaults.resolveProfile(globalOff, { enabled: true, freezeMotion: false });
  assert.equal(custom.enabled, false);
  assert.equal(custom.freezeMotion, false);

  const siteDisabled = MuffleDefaults.resolveProfile(MuffleDefaults.DEFAULT_PROFILE, { enabled: false });
  assert.equal(siteDisabled.enabled, false);
});

test("MuffleStorage: global and per-site override persistence", async () => {
  MuffleStorage._setStorageArea(createMemoryStorage());

  const initial = await MuffleStorage.getGlobalProfile();
  assert.deepEqual(initial, MuffleDefaults.DEFAULT_PROFILE);

  await MuffleStorage.setGlobalProfile({ calmTypography: false });
  const updated = await MuffleStorage.getGlobalProfile();
  assert.equal(updated.calmTypography, false);

  await MuffleStorage.setSiteOverride("Example.COM.", "off");
  const offResolved = await MuffleStorage.resolveForHostname("example.com");
  assert.equal(offResolved.enabled, false);

  await MuffleStorage.setSiteOverride("docs.example.com", {
    softenVisuals: { warmth: 40 }
  });
  const siteResolved = await MuffleStorage.resolveForHostname("docs.example.com");
  assert.equal(siteResolved.enabled, true);
  assert.equal(siteResolved.softenVisuals.warmth, 40);
  assert.equal(siteResolved.calmTypography, false);

  await MuffleStorage.removeSiteOverride("example.com");
  const restored = await MuffleStorage.resolveForHostname("example.com");
  assert.equal(restored.enabled, true);
});
