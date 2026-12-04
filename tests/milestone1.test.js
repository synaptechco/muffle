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
  assert.equal(MuffleDefaults.PRESETS.default.enabled, true);
  assert.equal(MuffleDefaults.PRESETS.default.hushMax, false);
  assert.equal(MuffleDefaults.PRESETS.hushMax.hushMax, true);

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

test("MuffleDefaults: resolveProfile handles off bypass, partial merge, and tabHush", () => {
  const globalProfile = MuffleDefaults.PRESETS.default;

  const bypassed = MuffleDefaults.resolveProfile(globalProfile, "off", false);
  assert.equal(bypassed.enabled, false);
  assert.equal(bypassed.hushMax, false);

  const hushedOverBypass = MuffleDefaults.resolveProfile(globalProfile, "off", true);
  assert.equal(hushedOverBypass.enabled, true);
  assert.equal(hushedOverBypass.hushMax, true);
  assert.equal(
    hushedOverBypass.softenVisuals.saturation,
    MuffleDefaults.PRESETS.hushMax.softenVisuals.saturation
  );

  const partial = MuffleDefaults.resolveProfile(
    globalProfile,
    { freezeMotion: false, softenVisuals: { saturation: 45 } },
    false
  );
  assert.equal(partial.enabled, true);
  assert.equal(partial.freezeMotion, false);
  assert.equal(partial.softenVisuals.saturation, 45);
  assert.equal(
    partial.softenVisuals.brightness,
    globalProfile.softenVisuals.brightness
  );
});

test("MuffleStorage: global, per-site overrides, and tabHush persistence", async () => {
  MuffleStorage._setStorageArea(createMemoryStorage());

  const initial = await MuffleStorage.getGlobalProfile();
  assert.deepEqual(initial, MuffleDefaults.DEFAULT_PROFILE);

  await MuffleStorage.setGlobalProfile({ calmTypography: false });
  const updated = await MuffleStorage.getGlobalProfile();
  assert.equal(updated.calmTypography, false);

  await MuffleStorage.setSiteOverride("Example.COM.", "off");
  const offResolved = await MuffleStorage.resolveForHostname("example.com", false);
  assert.equal(offResolved.enabled, false);

  await MuffleStorage.setSiteOverride("docs.example.com", {
    softenVisuals: { warmth: 40 }
  });
  const siteResolved = await MuffleStorage.resolveForHostname("docs.example.com", false);
  assert.equal(siteResolved.enabled, true);
  assert.equal(siteResolved.softenVisuals.warmth, 40);
  assert.equal(siteResolved.calmTypography, false);

  await MuffleStorage.removeSiteOverride("example.com");
  const restored = await MuffleStorage.resolveForHostname("example.com", false);
  assert.equal(restored.enabled, true);

  assert.equal(await MuffleStorage.getTabHush(42), false);
  await MuffleStorage.setTabHush(42, true);
  assert.equal(await MuffleStorage.getTabHush(42), true);
  await MuffleStorage.clearTabHush(42);
  assert.equal(await MuffleStorage.getTabHush(42), false);
});

test("MuffleStorage: exportJSON and importJSON validation & round-trip", async () => {
  MuffleStorage._setStorageArea(createMemoryStorage());

  await MuffleStorage.setGlobalProfile({
    freezeMotion: false,
    softenVisuals: { enabled: true, saturation: 55, brightness: 90, warmth: 20 }
  });
  await MuffleStorage.setSiteOverride("loud.site", "off");

  const json = await MuffleStorage.exportJSON();

  // Reset storage and re-import into a fresh store.
  MuffleStorage._setStorageArea(createMemoryStorage());
  const importRes = await MuffleStorage.importJSON(json);
  assert.equal(importRes.ok, true);

  const resolvedGlobal = await MuffleStorage.getGlobalProfile();
  assert.equal(resolvedGlobal.freezeMotion, false);
  assert.equal(resolvedGlobal.softenVisuals.saturation, 55);
  assert.equal(await MuffleStorage.getSiteOverride("loud.site"), "off");

  const badSyntax = await MuffleStorage.importJSON("{not json");
  assert.equal(badSyntax.ok, false);

  const badVersion = await MuffleStorage.importJSON(
    JSON.stringify({ version: 99, global: MuffleDefaults.DEFAULT_PROFILE })
  );
  assert.equal(badVersion.ok, false);

  const missingGlobal = await MuffleStorage.importJSON(JSON.stringify({ version: 1 }));
  assert.equal(missingGlobal.ok, false);
});
