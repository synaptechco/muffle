// @ts-nocheck
/**
 * Tests for Muffle 1.1: presets, storage additions, drift pinning, clutter
 * pop-ups and ads, sound, and the main-world guard.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

require("../src/shared/defaults.js");
require("../src/shared/storage.js");
const D = globalThis.MuffleDefaults;
const S = globalThis.MuffleStorage;

function memoryStorage() {
  const store = {};
  return {
    async get(keys) {
      const out = {};
      for (const k of [].concat(keys)) if (k in store) out[k] = structuredClone(store[k]);
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) store[k] = structuredClone(v);
    },
    store
  };
}

// ---------- Presets ----------

test("presets: every preset matches itself and the default is 'calm'", () => {
  for (const info of D.PRESET_INFO) {
    assert.equal(D.matchPreset(D.PRESETS[info.id]), info.id);
  }
  assert.equal(D.matchPreset(D.DEFAULT_PROFILE), "calm");
});

test("presets: tweaking any feature makes the profile 'tuned' (no match)", () => {
  assert.equal(D.matchPreset({ ...D.PRESETS.focus, easyReading: false }), null);
  const light = D.cloneProfile(D.PRESETS.light);
  light.softenVisuals.warmth = 36;
  assert.equal(D.matchPreset(light), null);
});

test("presets: matchPreset ignores the master switch and hidden slider values", () => {
  assert.equal(D.matchPreset({ ...D.PRESETS.motion, enabled: false }), "motion");
  const motion = D.cloneProfile(D.PRESETS.motion);
  motion.softenVisuals.saturation = 12; // softening is off, so sliders don't count
  assert.equal(D.matchPreset(motion), "motion");
});

test("presets: presetPatch carries features but not the master switch", () => {
  const patch = D.presetPatch("focus");
  assert.equal("enabled" in patch, false);
  assert.equal(patch.easyReading, true);
  assert.equal(D.presetPatch("nope"), null);
});

test("normalizeProfile fills new 1.1 keys for profiles saved by 1.0", () => {
  const old = { enabled: true, freezeMotion: false, calmTypography: true, clearClutter: true, softenVisuals: { enabled: true, saturation: 60, brightness: 90, warmth: 10 } };
  const p = D.normalizeProfile(old);
  assert.equal(p.freezeMotion, false);
  assert.equal(p.silenceAudio, D.DEFAULT_PROFILE.silenceAudio);
  assert.equal(p.quietAds, D.DEFAULT_PROFILE.quietAds);
  assert.equal(p.softenVisuals.saturation, 60);
});

// ---------- Storage ----------

test("storage: site overrides keep the new boolean keys", async () => {
  S._setStorageArea(memoryStorage());
  await S.setSiteOverride("example.com", { quietAds: false, easyReading: true, bogus: 1 });
  const o = await S.getSiteOverride("example.com");
  assert.deepEqual(o, { quietAds: false, easyReading: true });
  const resolved = await S.resolveForHostname("example.com");
  assert.equal(resolved.quietAds, false);
  assert.equal(resolved.easyReading, true);
});

test("storage: hidden selectors are per site, de-duplicated and removable", async () => {
  S._setStorageArea(memoryStorage());
  await S.addHiddenSelector("Example.com.", "#promo");
  await S.addHiddenSelector("example.com", "#promo");
  await S.addHiddenSelector("example.com", "body > div:nth-of-type(2)");
  assert.deepEqual(await S.getHiddenSelectors("example.com"), ["#promo", "body > div:nth-of-type(2)"]);
  assert.deepEqual(await S.getHiddenSelectors("other.com"), []);
  await S.removeHiddenSelector("example.com", "#promo");
  assert.deepEqual(await S.getHiddenSelectors("example.com"), ["body > div:nth-of-type(2)"]);
  await S.setHiddenSelectors("example.com", []);
  assert.deepEqual(await S.getHiddenSelectors("example.com"), []);
});

test("storage: onboarding flag", async () => {
  S._setStorageArea(memoryStorage());
  assert.equal(await S.isOnboarded(), false);
  await S.setOnboarded();
  assert.equal(await S.isOnboarded(), true);
});

// ---------- Content modules (minimal DOM) ----------

/** Node's global navigator is read-only; replace it for activation tests. */
function setNavigator() {
  Object.defineProperty(globalThis, "navigator", {
    value: { userActivation: { isActive: false } },
    configurable: true,
    writable: true
  });
}

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.id = "";
    this.className = "";
    this.attrs = new Map();
    this.isConnected = true;
    this.kids = [];
    this._rect = { width: 100, height: 100, bottom: 100, left: 0, top: 0 };
    this._style = { position: "static", display: "block", visibility: "visible" };
  }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return this._rect; }
  closest() { return null; }
  matches() { return false; }
  dispatchEvent(e) { (this.events ||= []).push(e.type); return true; }
}

function setupDom() {
  const html = new El("html");
  const body = new El("body");
  const head = new El("head");
  const appended = [];
  globalThis.Element = El;
  globalThis.HTMLElement = El;
  globalThis.HTMLImageElement = class extends El {};
  globalThis.innerWidth = 1000;
  globalThis.innerHeight = 800;
  globalThis.getComputedStyle = (el) => el._style;
  globalThis.document = {
    documentElement: html,
    body,
    head,
    createElement(tag) {
      const el = new El(tag);
      // Enough of CSSStyleDeclaration for drift's parser.
      el.style = {
        _t: "",
        set cssText(v) { this._t = v; },
        get cssText() { return this._t; },
        getPropertyValue(prop) {
          const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(this._t);
          return m ? m[1].trim() : "";
        }
      };
      el.remove = () => { el.isConnected = false; };
      return el;
    },
    getElementById(id) { return appended.find((e) => e.id === id && e.isConnected) || null; },
    addEventListener() {},
    removeEventListener() {}
  };
  head.appendChild = (el) => { appended.push(el); el.isConnected = true; return el; };
  html.appendChild = head.appendChild;
  return { html, body };
}

test("drift: pins scroll-linked parallax to where it started, then lets go", () => {
  const { html } = setupDom();
  setNavigator();
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  require("../src/content/modules/drift.js");
  const Drift = globalThis.MuffleDrift;
  Drift.update({ enabled: true, freezeMotion: true });

  const box = new El("div");
  let style = "";
  const write = (next) => {
    const old = style;
    style = next;
    box.getAttribute = (k) => (k === "style" ? style : null);
    Drift._onMutations([{ target: box, oldValue: old }]);
  };
  Drift._markScroll();
  write("transform: translateY(10px)");
  write("transform: translateY(20px)");
  assert.equal(box.hasAttribute("data-muffle-still"), false, "two moves aren't enough");
  write("transform: translateY(30px)");
  assert.equal(box.hasAttribute("data-muffle-still"), true);
  const sheet = document.getElementById("muffle-still-style");
  assert.match(sheet.textContent, /transform: none !important/);
  assert.equal(Drift.count(), 1);

  // A click moves it deliberately: the pin follows.
  navigator.userActivation.isActive = true;
  write("transform: translateY(99px)");
  assert.match(sheet.textContent, /translateY\(99px\) !important/);
  navigator.userActivation.isActive = false;

  Drift.update({ enabled: true, freezeMotion: false });
  assert.equal(box.hasAttribute("data-muffle-still"), false);
  assert.equal(document.getElementById("muffle-still-style"), null);
  assert.equal(Drift.count(), 0);
  void html;
});

test("drift: never pins page-sized smooth-scroll containers", () => {
  setupDom();
  setNavigator();
  const Drift = globalThis.MuffleDrift;
  Drift.update({ enabled: true, freezeMotion: true });
  const page = new El("div");
  page._rect = { width: 1000, height: 4000, bottom: 4000, left: 0, top: 0 };
  let style = "";
  for (let i = 1; i <= 5; i++) {
    const old = style;
    style = `transform: translateY(-${i * 50}px)`;
    page.getAttribute = (k) => (k === "style" ? style : null);
    Drift._markScroll();
    Drift._onMutations([{ target: page, oldValue: old }]);
  }
  assert.equal(page.hasAttribute("data-muffle-still"), false);
  Drift.update({ enabled: false });
});

test("clutter: hides an unprompted full-screen pop-up and unlocks scrolling; keeps user-opened ones", () => {
  const { html, body } = setupDom();
  setNavigator();
  require("../src/content/modules/clutter.js");
  const C = globalThis.MuffleClutter;

  const modal = new El("div");
  modal.className = "newsletter-modal";
  modal.setAttribute("role", "dialog");
  modal._style = { position: "fixed", display: "block", visibility: "visible" };
  modal._rect = { width: 1000, height: 800, bottom: 800, left: 0, top: 0 };
  const ad = new El("ins");
  body.querySelectorAll = (sel) => (sel.includes("adsbygoogle") ? [ad] : [modal]);

  C.update({ enabled: true, clearClutter: true, quietAds: true });
  assert.equal(modal.getAttribute("data-muffle-hidden"), "true");
  assert.equal(html.getAttribute("data-muffle-unlock-scroll"), "true");
  assert.equal(ad.getAttribute("data-muffle-ad"), "true");
  assert.equal(C.count(), 1);
  assert.equal(C.countAds(), 1);

  C.update({ enabled: true, clearClutter: false, quietAds: false });
  assert.equal(modal.hasAttribute("data-muffle-hidden"), false);
  assert.equal(html.hasAttribute("data-muffle-unlock-scroll"), false);
  assert.equal(ad.hasAttribute("data-muffle-ad"), false);

  // The user clicked "Sign in": the dialog they asked for stays.
  navigator.userActivation.isActive = true;
  C.update({ enabled: true, clearClutter: true, quietAds: false });
  assert.equal(modal.hasAttribute("data-muffle-hidden"), false);
  navigator.userActivation.isActive = false;
  C.update({ enabled: false });
});

test("sound: pauses autoplaying audio, mutes video, leaves user-started media alone", () => {
  const { body } = setupDom();
  const listeners = new Map();
  document.addEventListener = (t, fn) => listeners.set(t, fn);
  document.removeEventListener = (t) => listeners.delete(t);
  setNavigator();
  class Media extends El {
    constructor(tag) { super(tag); this.paused = false; this.muted = false; this.volume = 1; }
    pause() { this.paused = true; }
  }
  globalThis.HTMLMediaElement = Media;
  globalThis.HTMLAudioElement = class extends Media { constructor() { super("audio"); } };
  require("../src/content/modules/sound.js");
  const Snd = globalThis.MuffleSound;

  const audio = new HTMLAudioElement();
  const video = new Media("video");
  body.querySelectorAll = () => [audio, video];
  Snd.update({ enabled: true, silenceAudio: true });
  assert.equal(audio.paused, true);
  assert.equal(video.muted, true);
  assert.equal(Snd.count(), 2);

  // User clicks play on a podcast: allowed, and remembered.
  const podcast = new HTMLAudioElement();
  podcast.paused = false;
  navigator.userActivation.isActive = true;
  listeners.get("play")({ type: "play", target: podcast });
  navigator.userActivation.isActive = false;
  listeners.get("play")({ type: "play", target: podcast }); // auto-advance later
  assert.equal(podcast.paused, false);

  Snd.update({ enabled: true, silenceAudio: false });
  assert.equal(video.muted, false);
  assert.equal(listeners.has("play"), false);
});

// ---------- Main-world guard ----------

/**
 * Run main-world.js in a sandbox with a controllable clock and rAF.
 */
function loadMainWorld() {
  const attrs = new Map();
  const observers = [];
  let clock = 0;
  const rafQueue = [];
  const winListeners = new Map();
  const docEvents = [];
  class FakeMedia {
    constructor() { this.muted = false; this.volume = 1; this.plays = 0; }
    play() { this.plays++; return Promise.resolve(); }
  }
  class FakeAudioContext {
    constructor() { this.resumes = 0; }
    resume() { this.resumes++; return Promise.resolve(); }
  }
  class FakeSource {
    constructor(context) { this.context = context; this.started = false; }
    start() { this.started = true; }
    stop() { if (!this.started) throw new Error("InvalidStateError"); this.started = false; }
  }
  const win = {
    requestAnimationFrame(cb) { rafQueue.push(cb); return rafQueue.length; },
    cancelAnimationFrame() {},
    addEventListener(t, fn) { winListeners.set(t, fn); },
    removeEventListener() {},
    HTMLMediaElement: FakeMedia,
    AudioContext: FakeAudioContext,
    AudioScheduledSourceNode: FakeSource,
    Notification: { permission: "default", requestPermission: () => Promise.resolve("granted") }
  };
  const ctx = {
    window: win,
    navigator: { userActivation: { isActive: false } },
    performance: { now: () => clock },
    document: {
      documentElement: { getAttribute: (k) => attrs.get(k) ?? null },
      // Collected so tests can see listeners re-attach after document.open().
      listeners: [],
      visibilityState: "visible",
      querySelectorAll: () => [],
      dispatchEvent: (e) => docEvents.push(e),
      addEventListener(t) { this.listeners.push(t); }
    },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; observers.push(this); }
      observe(target) { this.target = target; }
      disconnect() { this.target = null; }
    },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    setTimeout: () => 0,
    setInterval: () => 0,
    Promise,
    Object
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../src/content/main-world.js"), "utf8"), ctx);
  return {
    win,
    ctx,
    FakeMedia,
    FakeSource,
    setAttrs(obj) {
      attrs.clear();
      for (const [k, v] of Object.entries(obj)) attrs.set(k, v);
      for (const o of observers) if (o.target) o.cb();
    },
    /** Simulate document.open(): a new <html> with these attributes. */
    replaceRoot(obj) {
      attrs.clear();
      for (const [k, v] of Object.entries(obj)) attrs.set(k, v);
      winListeners.clear();
      ctx.document.listeners.length = 0;
      ctx.document.documentElement = { getAttribute: (k) => attrs.get(k) ?? null };
      for (const o of observers) if (o.target === ctx.document) o.cb();
    },
    advance(ms) { clock += ms; },
    winListeners,
    rafQueue
  };
}

test("main world: holds animation loops while idle, releases on input and when turned off", () => {
  const mw = loadMainWorld();
  mw.setAttrs({ "data-muffle-enabled": "true", "data-muffle-motion": "true" });
  let runs = 0;
  const loop = () => { runs++; };

  // During the load grace period loops run normally.
  mw.win.requestAnimationFrame(loop);
  assert.equal(mw.rafQueue.length, 1);

  // Idle: the loop is held.
  mw.advance(10000);
  const id = mw.win.requestAnimationFrame(loop);
  assert.ok(id < 0);
  assert.equal(mw.rafQueue.length, 1);

  // User scrolls: held loops are released to the browser.
  mw.winListeners.get("wheel")();
  assert.equal(mw.rafQueue.length, 2);
  // ...and new frames run during the grace period.
  mw.win.requestAnimationFrame(loop);
  assert.equal(mw.rafQueue.length, 3);

  // Idle again, then Muffle is turned off: loops are released at once.
  mw.advance(10000);
  mw.win.requestAnimationFrame(loop);
  assert.equal(mw.rafQueue.length, 3);
  mw.setAttrs({});
  assert.equal(mw.rafQueue.length, 4);
  mw.win.requestAnimationFrame(loop);
  assert.equal(mw.rafQueue.length, 5, "off means pass-through");
  void runs;
});

test("main world: mutes surprise sound, allows clicked sound, declines unprompted notification prompts", async () => {
  const mw = loadMainWorld();
  mw.setAttrs({ "data-muffle-enabled": "true", "data-muffle-audio": "true", "data-muffle-clutter": "true" });
  const surprise = new mw.FakeMedia();
  mw.win.HTMLMediaElement.prototype.play.call(surprise);
  assert.equal(surprise.muted, true);
  assert.equal(surprise.plays, 1, "the page's play() still resolves");

  const clicked = new mw.FakeMedia();
  mw.ctx.navigator.userActivation.isActive = true;
  mw.win.HTMLMediaElement.prototype.play.call(clicked);
  assert.equal(clicked.muted, false);

  mw.ctx.navigator.userActivation.isActive = false;
  assert.equal(await mw.win.Notification.requestPermission(), "default");
  mw.ctx.navigator.userActivation.isActive = true;
  assert.equal(await mw.win.Notification.requestPermission(), "granted");

  // Turning sound-quieting off unmutes what Muffle muted.
  mw.setAttrs({ "data-muffle-enabled": "true" });
  assert.equal(surprise.muted, false);
});

test("main world: Web Audio unlocked by a clicked resume() keeps playing; a skipped sound can still be stopped", () => {
  const mw = loadMainWorld();
  mw.setAttrs({ "data-muffle-enabled": "true", "data-muffle-audio": "true" });
  const act = mw.ctx.navigator.userActivation;

  // A context made at load with no click: its sounds are skipped, and the
  // page's later stop() must not throw.
  const surprise = new mw.win.AudioContext();
  const blip = new mw.FakeSource(surprise);
  blip.start();
  assert.equal(blip.started, false);
  assert.doesNotThrow(() => blip.stop());

  // The common game pattern: unlock with resume() on a click, play later.
  const game = new mw.win.AudioContext();
  act.isActive = true;
  game.resume();
  act.isActive = false;
  assert.equal(game.resumes, 1, "the page's resume() still runs");
  const shot = new mw.FakeSource(game);
  shot.start();
  assert.equal(shot.started, true, "sound after a clicked resume() plays");
  assert.doesNotThrow(() => shot.stop());

  // A resume() without a click doesn't unlock anything.
  const sneaky = new mw.win.AudioContext();
  sneaky.resume();
  const ping = new mw.FakeSource(sneaky);
  ping.start();
  assert.equal(ping.started, false);
});

// ---------- Busy news pages (the Daily Mail litmus test) ----------

test("clutter: names ad slots by whole words in ids and classes, not substrings", () => {
  setupDom();
  setNavigator();
  require("../src/content/modules/clutter.js");
  const C = globalThis.MuffleClutter;
  const el = (id, className) => Object.assign(new El("div"), { id, className });

  for (const [id, cls] of [
    ["billBoard", "adHolder billboard"],
    ["", "dmg-ads dmg-ads-justify-center"],
    ["sidebar_advert", ""],
    ["", "sponsored-content"],
    ["leaderAd", ""]
  ]) {
    assert.equal(C.isNamedAd(el(id, cls)), true, `${id} ${cls}`);
  }
  for (const [id, cls] of [
    ["header", "site-header"],
    ["", "download-button"],
    ["", "shadow loader"],
    ["", "molads_channel_feed_on"],
    ["", "add-to-cart"]
  ]) {
    assert.equal(C.isNamedAd(el(id, cls)), false, `${id} ${cls}`);
  }
  // A page-sized wrapper or one holding the story is never an ad.
  const wrapper = el("", "ad-wrapper");
  wrapper._rect = { width: 1000, height: 800, bottom: 800, left: 0, top: 0 };
  assert.equal(C.isNamedAd(wrapper), false);
  const story = el("", "ads-and-story");
  story.querySelector = (sel) => (sel.includes("article") ? new El("article") : null);
  assert.equal(C.isNamedAd(story), false);
});

test("clutter: an ad slot found after its inner frame is faded and counted once", () => {
  const { body } = setupDom();
  setNavigator();
  require("../src/content/modules/clutter.js");
  const C = globalThis.MuffleClutter;

  const inner = new El("div");
  inner.id = "google_ads_iframe_/1/home_0__container__";
  const outer = Object.assign(new El("aside"), { className: "dmg-ads dmg-ads-mpu" });
  outer.querySelectorAll = (sel) => (sel === "[data-muffle-ad]" && inner.hasAttribute("data-muffle-ad") ? [inner] : []);
  // The known-markup pass finds the inner frame first, the word pass the slot.
  body.querySelectorAll = (sel) => (sel.includes("google_ads_iframe") ? [inner] : sel.includes('[class*="ad" i]') ? [outer] : []);

  C.update({ enabled: true, clearClutter: false, quietAds: true });
  assert.equal(outer.getAttribute("data-muffle-ad"), "true");
  assert.equal(inner.hasAttribute("data-muffle-ad"), false, "no double fade");
  assert.equal(C.countAds(), 1);
  C.update({ enabled: false });
});

test("clutter: the viewport sweep hides a player that starts floating after it was added", () => {
  const { body } = setupDom();
  setNavigator();
  require("../src/content/modules/clutter.js");
  const C = globalThis.MuffleClutter;

  const player = new El("div");
  player.querySelector = (sel) => (sel.includes("video") ? new El("video") : null);
  player.parentElement = body;
  const video = new El("video");
  video.parentElement = player;
  document.elementsFromPoint = () => [video];

  C.update({ enabled: true, clearClutter: true, quietAds: false });
  assert.equal(player.hasAttribute("data-muffle-hidden"), false, "inline player stays");

  // The page adds a class that pins it to the corner as you scroll.
  player._style = { position: "fixed", display: "block", visibility: "visible" };
  player._rect = { width: 485, height: 291, bottom: 790, left: 500, top: 499 };
  C.sweepViewport();
  assert.equal(player.getAttribute("data-muffle-hidden"), "true");
  assert.equal(C.count(), 1);
  C.update({ enabled: false });
});

test("main world: follows a document.open() rewrite and re-attaches its listeners", () => {
  const mw = loadMainWorld();
  mw.setAttrs({ "data-muffle-enabled": "true", "data-muffle-audio": "true" });

  // An ad frame rewrites itself; listeners are erased and <html> is new.
  mw.replaceRoot({ "data-muffle-enabled": "true", "data-muffle-audio": "true" });
  assert.ok(mw.winListeners.has("wheel"), "intent listeners are back");
  assert.ok(mw.winListeners.has("pointerover"), "hovering counts as intent");

  const surprise = new mw.FakeMedia();
  mw.win.HTMLMediaElement.prototype.play.call(surprise);
  assert.equal(surprise.muted, true, "still calming after the rewrite");

  // Content script turns audio off on the new <html>: the guard hears it.
  mw.setAttrs({ "data-muffle-enabled": "true" });
  const later = new mw.FakeMedia();
  mw.win.HTMLMediaElement.prototype.play.call(later);
  assert.equal(later.muted, false);
});
