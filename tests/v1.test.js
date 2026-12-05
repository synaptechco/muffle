// @ts-nocheck
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

require("../src/shared/defaults.js");
const MuffleDefaults = globalThis.MuffleDefaults;

// Minimal DOM shims for testing modules in Node without external dependencies.
class MockElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.id = "";
    this.className = "";
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.isConnected = true;
    this.style = {
      cssText: "",
      width: "",
      height: "",
      setProperty() {},
      removeProperty() {}
    };
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
    if (k === "id") this.id = String(v);
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  hasAttribute(k) {
    return this.attributes.has(k);
  }
  removeAttribute(k) {
    this.attributes.delete(k);
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    this.isConnected = false;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  getBoundingClientRect() {
    return this._rect || { width: 0, height: 0, bottom: 0 };
  }
}

class MockVideoElement extends MockElement {
  constructor() {
    super("video");
    this.autoplay = false;
    this.muted = false;
    this.paused = true;
    this.pauseCalls = 0;
  }
  pause() {
    this.paused = true;
    this.pauseCalls++;
  }
}

class MockImageElement extends MockElement {
  constructor() {
    super("img");
  }
}

globalThis.Element = MockElement;
globalThis.HTMLElement = MockElement;
globalThis.HTMLVideoElement = MockVideoElement;
globalThis.HTMLImageElement = MockImageElement;
globalThis.NodeFilter = { SHOW_TEXT: 4 };
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;

const rootEl = new MockElement("html");
const bodyEl = new MockElement("body");
rootEl.appendChild(bodyEl);

globalThis.document = {
  documentElement: rootEl,
  body: bodyEl,
  createElement(tag) {
    return new MockElement(tag);
  },
  getElementById(id) {
    return rootEl.children.find((c) => c.id === id) || null;
  },
  createTreeWalker(root) {
    const nodes = root._textNodes || [];
    let idx = 0;
    return {
      nextNode() {
        return idx < nodes.length ? nodes[idx++] : null;
      }
    };
  }
};

require("../src/content/modules/visual.js");
require("../src/content/modules/typography.js");
require("../src/content/modules/motion.js");
require("../src/content/modules/clutter.js");

test("manifest.json references all existing content scripts and popup assets", () => {
  const rootDir = path.resolve(__dirname, "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  assert.equal(manifest.version, "1.1.0");

  for (const entry of manifest.content_scripts) {
    for (const rel of [...(entry.js || []), ...(entry.css || [])]) {
      assert.equal(fs.existsSync(path.join(rootDir, rel)), true, `Missing ${rel}`);
    }
  }
  for (const rel of manifest.background.scripts) {
    assert.equal(fs.existsSync(path.join(rootDir, rel)), true, `Missing ${rel}`);
  }
  // The main-world guard must run in the page's world to reach rAF and audio.
  assert.ok(manifest.content_scripts.some((c) => c.world === "MAIN" && c.js.includes("src/content/main-world.js")));
  assert.ok(manifest.commands["toggle-site"]);
  assert.ok(manifest.commands["hide-element"]);
  assert.equal(fs.existsSync(path.join(rootDir, manifest.action.default_popup)), true);
  assert.equal(fs.existsSync(path.join(rootDir, manifest.background.service_worker)), true);
});

test("MuffleVisual: creates and cleanly removes #muffle-visual-overlay", () => {
  const MuffleVisual = globalThis.MuffleVisual;
  MuffleVisual.update(MuffleDefaults.DEFAULT_PROFILE);
  assert.ok(globalThis.document.getElementById(MuffleVisual.OVERLAY_ID));

  MuffleVisual.update({ ...MuffleDefaults.DEFAULT_PROFILE, enabled: false });
  assert.equal(globalThis.document.getElementById(MuffleVisual.OVERLAY_ID), null);
});

test("MuffleTypography: detects ALL-CAPS, converts to sentence case, and reverts", () => {
  const MuffleTypography = globalThis.MuffleTypography;
  assert.equal(MuffleTypography.isAllCapsText("BREAKING NEWS: AI UPDATE"), true);
  assert.equal(MuffleTypography.isAllCapsText("Normal Heading"), false);
  assert.equal(
    MuffleTypography.toSentenceCase("BREAKING NEWS: AI UPDATE! MORE DETAILS."),
    "Breaking news: AI update! More details."
  );

  const heading = new MockElement("h1");
  const textNode = { nodeValue: "URGENT FLASHING ALERT", isConnected: true };
  heading._textNodes = [textNode];
  bodyEl.querySelectorAll = (sel) => (sel.includes("h1") ? [heading] : []);

  MuffleTypography.update(MuffleDefaults.DEFAULT_PROFILE);
  assert.equal(textNode.nodeValue, "Urgent flashing alert");

  MuffleTypography.update({ ...MuffleDefaults.DEFAULT_PROFILE, calmTypography: false });
  assert.equal(textNode.nodeValue, "URGENT FLASHING ALERT");
  bodyEl.querySelectorAll = () => [];
});

test("MuffleMotion: blocks video autoplay, pauses playing video, and restores on disable", () => {
  const MuffleMotion = globalThis.MuffleMotion;
  const video = new MockVideoElement();
  video.autoplay = true;
  video.setAttribute("autoplay", "");
  video.paused = false;

  bodyEl.querySelectorAll = (sel) => (sel === "video" ? [video] : []);

  MuffleMotion.update(MuffleDefaults.DEFAULT_PROFILE);
  assert.equal(video.autoplay, false);
  assert.equal(video.hasAttribute("autoplay"), false);
  assert.equal(video.paused, true);
  assert.equal(video.pauseCalls, 1);

  MuffleMotion.update({ ...MuffleDefaults.DEFAULT_PROFILE, freezeMotion: false });
  assert.equal(video.autoplay, true);
  assert.equal(video.hasAttribute("autoplay"), true);
  bodyEl.querySelectorAll = () => [];
});

test("MuffleMotion: pauses script-started video without a gesture, allows user playback", () => {
  const MuffleMotion = globalThis.MuffleMotion;
  /** @type {Map<string, Function>} */
  const listeners = new Map();
  document.addEventListener = (type, fn) => listeners.set(type, fn);
  document.removeEventListener = (type) => listeners.delete(type);
  const activation = { isActive: false };
  Object.defineProperty(globalThis, "navigator", {
    value: { userActivation: activation },
    configurable: true
  });

  // A muted video already playing when Muffle activates (JS autoplay).
  const bgVideo = new MockVideoElement();
  bgVideo.muted = true;
  bgVideo.paused = false;
  // A video the user is watching with sound.
  const userVideo = new MockVideoElement();
  userVideo.paused = false;
  bodyEl.querySelectorAll = (sel) => (sel === "video" ? [bgVideo, userVideo] : []);

  MuffleMotion.update(MuffleDefaults.DEFAULT_PROFILE);
  assert.equal(bgVideo.paused, true);
  assert.equal(userVideo.paused, false);
  assert.equal(typeof listeners.get("play"), "function");

  // Script calls play() with no user gesture -> paused.
  const scripted = new MockVideoElement();
  scripted.paused = false;
  listeners.get("play")({ target: scripted });
  assert.equal(scripted.paused, true);

  // User clicks play -> left alone.
  activation.isActive = true;
  const clicked = new MockVideoElement();
  clicked.paused = false;
  listeners.get("play")({ target: clicked });
  assert.equal(clicked.paused, false);

  MuffleMotion.update({ ...MuffleDefaults.DEFAULT_PROFILE, freezeMotion: false });
  assert.equal(listeners.has("play"), false);
  bodyEl.querySelectorAll = () => [];
  delete document.addEventListener;
  delete document.removeEventListener;
});

test("MuffleClutter: suppresses fixed cookie/chat widgets conservatively and reverts", () => {
  const MuffleClutter = globalThis.MuffleClutter;
  const cookieBanner = new MockElement("div");
  cookieBanner.id = "cookie-consent-banner";
  cookieBanner._rect = { width: 400, height: 100, bottom: 800 };

  const mainNav = new MockElement("nav");
  mainNav.id = "cookie-nav-false-positive";
  mainNav._rect = { width: 1280, height: 60, bottom: 60 };

  globalThis.getComputedStyle = () => ({
    display: "block",
    visibility: "visible",
    position: "fixed"
  });

  bodyEl.querySelectorAll = () => [cookieBanner, mainNav];

  MuffleClutter.update(MuffleDefaults.DEFAULT_PROFILE);
  assert.equal(cookieBanner.getAttribute("data-muffle-hidden"), "true");
  assert.equal(mainNav.hasAttribute("data-muffle-hidden"), false);

  MuffleClutter.update({ ...MuffleDefaults.DEFAULT_PROFILE, clearClutter: false });
  assert.equal(cookieBanner.hasAttribute("data-muffle-hidden"), false);
  bodyEl.querySelectorAll = () => [];
});
