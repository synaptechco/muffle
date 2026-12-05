/**
 * Muffle Drift module (part of Freeze Motion):
 * Catches motion that scripts drive by rewriting inline styles every frame,
 * which CSS rules cannot reach:
 * - Scroll-linked parallax (Rellax, GSAP ScrollTrigger, skrollr, custom code)
 * - Auto-advancing carousels and JS tickers
 *
 * How: a MutationObserver watches inline `style` writes. An element whose
 * transform keeps changing while the user isn't pointing at or clicking it is
 * pinned to where it started, using an !important rule in a stylesheet Muffle
 * owns. If the user clicks (a carousel arrow, say), the pin follows them.
 *
 * Also pauses common carousel libraries the polite way: by telling them the
 * pointer is resting on them, which their "pause on hover" options obey.
 *
 * Reversible: removing the attribute and stylesheet restores the page.
 */
(() => {
  let active = false;

  const STYLE_ID = "muffle-still-style";
  const STILL_ATTR = "data-muffle-still";

  /** Properties pinned when an element drifts. Opacity is left alone so
   *  fade-in content never gets stuck half-visible. */
  const LOCK_PROPS = Object.freeze(["transform", "translate", "rotate", "scale"]);

  /** Scroll-linked motion: this many changes within the window → pin. */
  const SCROLL_LIMIT = 3;
  const SCROLL_WINDOW_MS = 1500;
  /** Self-propelled motion (carousels, tickers): fewer, slower changes → pin. */
  const AUTO_LIMIT = 2;
  const AUTO_WINDOW_MS = 12000;

  const CAROUSEL_SELECTOR = [
    '[aria-roledescription="carousel" i]',
    ".swiper",
    ".swiper-container",
    ".slick-slider",
    ".splide",
    ".glide",
    ".flickity-enabled",
    ".owl-carousel",
    ".keen-slider",
    ".embla",
    ".carousel[data-bs-ride]",
    ".carousel[data-ride]"
  ].join(", ");

  /**
   * @typedef {{ first: number, count: number, baseline: string, scrolling: boolean }} DriftTrack
   */

  /** @type {WeakMap<HTMLElement, DriftTrack>} */
  const tracking = new WeakMap();
  /** @type {Map<HTMLElement, string>} element → lock id */
  const locked = new Map();
  /** @type {Map<string, string>} lock id → CSS rule */
  const rules = new Map();
  /** @type {Set<Element>} */
  const pausedCarousels = new Set();
  let nextId = 1;

  let lastPointerMove = -Infinity;
  let lastScroll = -Infinity;

  /** @type {MutationObserver | null} */
  let observer = null;
  /** @type {HTMLDivElement | null} */
  let scratch = null;

  /**
   * @returns {number}
   */
  function now() {
    return globalThis.performance?.now?.() ?? Date.now();
  }

  /**
   * True while the user has just clicked, tapped or pressed a key.
   * @returns {boolean}
   */
  function hasUserGesture() {
    const activation = /** @type {any} */ (globalThis.navigator)?.userActivation;
    return Boolean(activation?.isActive);
  }

  /**
   * Parse an inline style string and read the lockable properties.
   * @param {string} cssText
   * @returns {Record<string, string>}
   */
  function readLockProps(cssText) {
    if (!scratch) scratch = document.createElement("div");
    scratch.style.cssText = cssText || "";
    /** @type {Record<string, string>} */
    const out = {};
    for (const prop of LOCK_PROPS) {
      out[prop] = scratch.style.getPropertyValue(prop) || "";
    }
    return out;
  }

  /**
   * Whether two inline style strings differ in a lockable property.
   * @param {string} before
   * @param {string} after
   * @returns {boolean}
   */
  function movedBetween(before, after) {
    const a = readLockProps(before);
    const b = readLockProps(after);
    return LOCK_PROPS.some((prop) => a[prop] !== b[prop]);
  }

  /**
   * Never pin page-sized containers: smooth-scroll libraries move the whole
   * page with transforms, and pinning those would stop scrolling.
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  function isLockable(el) {
    if (!el.isConnected) return false;
    const tag = el.tagName;
    if (tag === "HTML" || tag === "BODY") return false;
    if (el.closest?.("[data-muffle-ui]")) return false;
    const rect = el.getBoundingClientRect();
    const vw = globalThis.innerWidth || 1280;
    const vh = globalThis.innerHeight || 800;
    if (rect.height > vh * 1.5) return false;
    if ((rect.width * rect.height) / (vw * vh) > 0.6) return false;
    return true;
  }

  /**
   * Write all pin rules into Muffle's stylesheet.
   */
  function flushRules() {
    let style = document.getElementById(STYLE_ID);
    if (rules.size === 0) {
      style?.remove();
      return;
    }
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      style.setAttribute("data-muffle-ui", "true");
      (document.head || document.documentElement).appendChild(style);
    }
    style.textContent = [...rules.values()].join("\n");
  }

  /**
   * Pin an element's lockable properties to the given inline style values.
   * @param {HTMLElement} el
   * @param {string} cssText
   */
  function pin(el, cssText) {
    let id = locked.get(el);
    if (!id) {
      id = String(nextId++);
      locked.set(el, id);
      el.setAttribute(STILL_ATTR, id);
    }
    const values = readLockProps(cssText);
    const decls = LOCK_PROPS.map((prop) => `${prop}: ${values[prop] || "none"} !important;`).join(" ");
    rules.set(id, `[${STILL_ATTR}="${id}"] { ${decls} }`);
    flushRules();
  }

  /**
   * Handle a batch of inline style writes.
   * @param {MutationRecord[]} mutations
   */
  function onMutations(mutations) {
    if (!active) return;
    const t = now();
    const gesture = hasUserGesture();
    const scrolling = t - lastScroll < 400;
    // The pointer is moving and the page isn't scrolling: a hover effect or
    // drag the user is driving. Leave it alone.
    const pointing = !scrolling && t - lastPointerMove < 400;

    for (const mutation of mutations) {
      const el = /** @type {HTMLElement} */ (mutation.target);
      if (!(el instanceof HTMLElement)) continue;
      const before = mutation.oldValue || "";
      const after = el.getAttribute("style") || "";
      if (!movedBetween(before, after)) continue;

      if (locked.has(el)) {
        // The user clicked a control (carousel arrow): follow them.
        if (gesture) pin(el, after);
        continue;
      }
      if (gesture || pointing) {
        tracking.delete(el);
        continue;
      }

      const limit = scrolling ? SCROLL_LIMIT : AUTO_LIMIT;
      const windowMs = scrolling ? SCROLL_WINDOW_MS : AUTO_WINDOW_MS;
      let track = tracking.get(el);
      if (!track || t - track.first > windowMs || track.scrolling !== scrolling) {
        track = { first: t, count: 0, baseline: before, scrolling };
        tracking.set(el, track);
      }
      track.count++;
      if (track.count >= limit && isLockable(el)) {
        tracking.delete(el);
        pin(el, track.baseline);
      }
    }
  }

  /** @param {Event} _e */
  function onScroll(_e) {
    lastScroll = now();
  }

  /** @param {Event} _e */
  function onPointerMove(_e) {
    lastPointerMove = now();
  }

  /**
   * Ask carousel libraries to pause by signalling a resting pointer.
   * @param {ParentNode} root
   */
  function pauseCarousels(root) {
    if (typeof root.querySelectorAll !== "function") return;
    /** @type {Element[]} */
    const found = [];
    if (root instanceof Element && root.matches?.(CAROUSEL_SELECTOR)) found.push(root);
    root.querySelectorAll(CAROUSEL_SELECTOR).forEach((el) => found.push(el));
    for (const el of found) {
      if (pausedCarousels.has(el)) continue;
      pausedCarousels.add(el);
      try {
        const opts = { bubbles: false, cancelable: false };
        if (typeof PointerEvent === "function") el.dispatchEvent(new PointerEvent("pointerenter", opts));
        el.dispatchEvent(new MouseEvent("mouseenter", opts));
        el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      } catch {
        // Ignore pages that throw from their own listeners.
      }
    }
  }

  /**
   * Scan a subtree for carousels and drop pins on removed elements.
   * @param {ParentNode} root
   */
  function scan(root) {
    if (!active || !root) return;
    pauseCarousels(root);
    for (const [el, id] of locked) {
      if (!el.isConnected) {
        locked.delete(el);
        rules.delete(id);
      }
    }
  }

  /**
   * Remove every pin and stop observing.
   */
  function revertAll() {
    for (const el of locked.keys()) {
      el.removeAttribute(STILL_ATTR);
    }
    locked.clear();
    rules.clear();
    flushRules();
    for (const el of pausedCarousels) {
      try {
        el.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
        if (typeof PointerEvent === "function") {
          el.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false }));
        }
      } catch {
        // Ignore.
      }
    }
    pausedCarousels.clear();
  }

  /**
   * @param {boolean} on
   */
  function setWatching(on) {
    if (on) {
      if (!observer && typeof MutationObserver === "function" && document.documentElement) {
        observer = new MutationObserver(onMutations);
        observer.observe(document.documentElement, {
          subtree: true,
          attributes: true,
          attributeFilter: ["style"],
          attributeOldValue: true
        });
      }
      globalThis.addEventListener?.("scroll", onScroll, { capture: true, passive: true });
      globalThis.addEventListener?.("wheel", onScroll, { capture: true, passive: true });
      globalThis.addEventListener?.("pointermove", onPointerMove, { capture: true, passive: true });
    } else {
      observer?.disconnect();
      observer = null;
      globalThis.removeEventListener?.("scroll", onScroll, { capture: true });
      globalThis.removeEventListener?.("wheel", onScroll, { capture: true });
      globalThis.removeEventListener?.("pointermove", onPointerMove, { capture: true });
    }
  }

  /**
   * Update module state from the resolved MuffleProfile.
   * @param {any} profile
   */
  function update(profile) {
    const shouldEnable = Boolean(profile?.enabled && profile?.freezeMotion);
    if (shouldEnable === active) {
      if (active && document.body) scan(document.body);
      return;
    }
    active = shouldEnable;
    setWatching(active);
    if (active) {
      if (document.body) scan(document.body);
    } else {
      revertAll();
    }
  }

  /** @type {any} */ (globalThis).MuffleDrift = {
    update,
    scan,
    isActive: () => active,
    count: () => locked.size + pausedCarousels.size,
    // Exposed for unit tests.
    _onMutations: onMutations,
    _markScroll: onScroll
  };
})();
