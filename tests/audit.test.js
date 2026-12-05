// @ts-nocheck
/**
 * Tests for the fixes from the repo audit: editors are left alone, removed
 * elements are forgotten, frames aren't softened twice, picked selectors
 * stay anchored, and hostnames are looked up the same way everywhere.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

require("../src/shared/defaults.js");
require("../src/shared/storage.js");
const D = globalThis.MuffleDefaults;
const S = globalThis.MuffleStorage;

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.id = "";
    this.className = "";
    this.attrs = new Map();
    this.isConnected = true;
    this.children = [];
    this.parentElement = null;
    this.style = { cssText: "" };
    this._rect = { width: 400, height: 100, bottom: 800, left: 0, top: 700 };
  }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
  remove() { this.isConnected = false; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return this._rect; }
  closest() { return null; }
  matches() { return false; }
}

const html = new El("html");
const body = html.appendChild(new El("body"));

globalThis.Element = El;
globalThis.HTMLElement = El;
globalThis.HTMLImageElement = class extends El { constructor() { super("img"); } };
globalThis.HTMLVideoElement = class extends El { constructor() { super("video"); } };
globalThis.NodeFilter = { SHOW_TEXT: 4 };
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;
globalThis.document = {
  documentElement: html,
  body,
  createElement: (tag) => new El(tag),
  getElementById: (id) => html.children.find((c) => c.id === id && c.isConnected) || null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
  createTreeWalker(root) {
    const nodes = root._textNodes || [];
    let i = 0;
    return { nextNode: () => (i < nodes.length ? nodes[i++] : null) };
  }
};

test("typography: headings in an editor keep what the user typed", () => {
  require("../src/content/modules/typography.js");
  const T = globalThis.MuffleTypography;
  const typed = { nodeValue: "IMPORTANT NOTICE", isConnected: true };
  const editorHeading = Object.assign(new El("h2"), { isContentEditable: true, _textNodes: [typed] });
  body.querySelectorAll = (sel) => (sel.includes("h1") ? [editorHeading] : []);

  T.update(D.DEFAULT_PROFILE);
  assert.equal(typed.nodeValue, "IMPORTANT NOTICE");
  assert.equal(T.count(), 0);
  T.update({ enabled: false });
  body.querySelectorAll = () => [];
});

test("typography: turning off keeps text the page changed since", () => {
  const T = globalThis.MuffleTypography;
  const score = { nodeValue: "LIVE SCORE TWO ONE", isConnected: true };
  const plain = { nodeValue: "BREAKING NEWS TODAY", isConnected: true };
  const heading = Object.assign(new El("h1"), { _textNodes: [score, plain] });
  body.querySelectorAll = (sel) => (sel.includes("h1") ? [heading] : []);

  T.update(D.DEFAULT_PROFILE);
  assert.equal(score.nodeValue, "Live score two one");
  score.nodeValue = "LIVE SCORE THREE ONE"; // the page updates the heading

  T.update({ enabled: false });
  assert.equal(score.nodeValue, "LIVE SCORE THREE ONE", "page's newer text wins");
  assert.equal(plain.nodeValue, "BREAKING NEWS TODAY", "untouched text is restored");
  body.querySelectorAll = () => [];
});

test("motion: a removed GIF takes its still canvas with it and leaves the tally", () => {
  require("../src/content/modules/motion.js");
  const M = globalThis.MuffleMotion;
  const img = Object.assign(new HTMLImageElement(), {
    currentSrc: "https://example.com/cat.gif",
    complete: true,
    naturalWidth: 10,
    naturalHeight: 10
  });
  let canvas = null;
  img.parentNode = { insertBefore: (c) => { canvas = c; } };
  globalThis.document.createElement = (tag) => {
    const el = new El(tag);
    if (tag === "canvas") el.getContext = () => ({ drawImage() {} });
    return el;
  };
  globalThis.getComputedStyle = () => ({ width: "10px", height: "10px", objectFit: "" });
  body.querySelectorAll = (sel) => (sel === "img" ? [img] : []);

  M.update(D.DEFAULT_PROFILE);
  assert.ok(canvas, "GIF frozen onto a canvas");
  assert.equal(M.count(), 1);

  img.isConnected = false; // the feed scrolls it away
  M.prune();
  assert.equal(canvas.isConnected, false, "no ghost picture left behind");
  assert.equal(M.count(), 0);
  M.update({ enabled: false });
  body.querySelectorAll = () => [];
  globalThis.document.createElement = (tag) => new El(tag);
});

test("motion: a GIF inside an editor is not swapped for a canvas", () => {
  const M = globalThis.MuffleMotion;
  const img = Object.assign(new HTMLImageElement(), {
    currentSrc: "https://example.com/cat.gif",
    complete: true,
    naturalWidth: 10,
    naturalHeight: 10,
    isContentEditable: true
  });
  img.parentNode = { insertBefore: () => assert.fail("canvas inserted into an editor") };
  body.querySelectorAll = (sel) => (sel === "img" ? [img] : []);
  M.update(D.DEFAULT_PROFILE);
  assert.equal(M.count(), 0);
  M.update({ enabled: false });
  body.querySelectorAll = () => [];
});

test("clutter: a hidden bar the page removed is no longer counted", () => {
  require("../src/content/modules/clutter.js");
  const C = globalThis.MuffleClutter;
  const banner = Object.assign(new El("div"), { id: "cookie-consent" });
  globalThis.getComputedStyle = () => ({ position: "fixed", display: "block", visibility: "visible" });
  body.querySelectorAll = (sel) => (sel.startsWith("div") ? [banner] : []);

  C.update({ enabled: true, clearClutter: true, quietAds: false });
  assert.equal(C.count(), 1);
  banner.isConnected = false;
  C.prune();
  assert.equal(C.count(), 0);
  C.update({ enabled: false });
  body.querySelectorAll = () => [];
});

test("visual: frames don't add a second softening layer", () => {
  const visualPath = require.resolve("../src/content/modules/visual.js");
  globalThis.self = globalThis;
  globalThis.top = {}; // loaded inside a frame
  delete require.cache[visualPath];
  require(visualPath);
  globalThis.MuffleVisual.update(D.DEFAULT_PROFILE);
  assert.equal(document.getElementById("muffle-visual-overlay"), null);

  globalThis.top = globalThis; // and in the top page it still appears
  delete require.cache[visualPath];
  require(visualPath);
  globalThis.MuffleVisual.update(D.DEFAULT_PROFILE);
  assert.ok(document.getElementById("muffle-visual-overlay"));
  globalThis.MuffleVisual.update({ enabled: false });
  delete globalThis.top;
  delete globalThis.self;
});

test("picker: a deep element's selector is anchored at <body>", () => {
  require("../src/content/modules/picker.js");
  let cur = body;
  for (let i = 0; i < 14; i++) cur = cur.appendChild(new El("div"));
  const selector = globalThis.MufflePicker.selectorFor(cur);
  assert.ok(selector.startsWith("body > "), selector);
  assert.equal(selector.split(" > ").length, 15);
  body.children = [];
});

test("storage: tab URLs give the same hostname storage saves under", () => {
  assert.deepEqual(S.parseTabUrl("https://Example.com./page"), { supported: true, hostname: "example.com" });
  assert.equal(S.parseTabUrl("file:///C:/notes.html").supported, true);
  assert.equal(S.parseTabUrl("chrome://extensions").supported, false);
  assert.deepEqual(S.parseTabUrl(undefined), { supported: false, hostname: "" });
});
