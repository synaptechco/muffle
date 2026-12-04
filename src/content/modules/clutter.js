/**
 * Muffle Clutter module:
 * - Conservative, reversible suppression of sticky/fixed chat bubbles,
 *   cookie/consent banners, and floating promo/newsletter bars.
 * - Never hides <main>, <article>, <nav>, or large primary content containers.
 */
(() => {
  let active = false;

  /** @type {Set<HTMLElement>} */
  const hiddenElements = new Set();

  const CLUTTER_PATTERN =
    /\b(cookie|consent|gdpr|ccpa|onetrust|cookiebot|intercom|drift|zendesk|hubspot|crisp|tawk|livechat|chat-widget|chatbot|newsletter|subscribe-bar|promo-bar|announcement-bar|sticky-banner|floating-cta)\b/i;

  const CANDIDATE_SELECTOR =
    'div, aside, section, footer, [role="dialog"], [role="banner"], [role="complementary"]';

  /**
   * Check whether an element is safe and appropriate to suppress as clutter.
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  function isClutterCandidate(el) {
    if (!el || !el.isConnected) return false;
    if (el.id === "muffle-visual-overlay" || el.hasAttribute("data-muffle-hidden")) {
      return false;
    }

    const tag = el.tagName;
    if (tag === "HTML" || tag === "BODY" || tag === "MAIN" || tag === "ARTICLE" || tag === "NAV") {
      return false;
    }

    // Never hide containers that hold primary content or navigation.
    if (el.querySelector("main, article, nav")) {
      return false;
    }

    const style = globalThis.getComputedStyle?.(el);
    if (!style) return false;
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }

    const isPinned = style.position === "fixed" || style.position === "sticky";
    if (!isPinned) return false;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;

    const vw = globalThis.innerWidth || 1280;
    const vh = globalThis.innerHeight || 800;
    const areaRatio = (rect.width * rect.height) / (vw * vh);

    // Conservative guard: never hide large overlays/containers.
    if (areaRatio > 0.45) {
      return false;
    }

    const descriptor = `${el.id} ${typeof el.className === "string" ? el.className : ""} ${el.getAttribute("aria-label") || ""}`;
    if (CLUTTER_PATTERN.test(descriptor)) {
      return true;
    }

    // Small fixed corner floating widget (e.g. unlabeled chat/help bubble).
    if (
      style.position === "fixed" &&
      rect.width <= 120 &&
      rect.height <= 120 &&
      rect.bottom >= vh - 160
    ) {
      return true;
    }

    return false;
  }

  /**
   * Scan a root node for clutter elements and mark them hidden.
   * @param {ParentNode} root
   */
  function scan(root) {
    if (!active || !root || !document.body) return;
    if (root instanceof HTMLElement && isClutterCandidate(root)) {
      root.setAttribute("data-muffle-hidden", "true");
      hiddenElements.add(root);
    }
    if (typeof root.querySelectorAll === "function") {
      root.querySelectorAll(CANDIDATE_SELECTOR).forEach((node) => {
        const el = /** @type {HTMLElement} */ (node);
        if (isClutterCandidate(el)) {
          el.setAttribute("data-muffle-hidden", "true");
          hiddenElements.add(el);
        }
      });
    }
  }

  /**
   * Restore all suppressed clutter elements.
   */
  function revertAll() {
    for (const el of hiddenElements) {
      el.removeAttribute("data-muffle-hidden");
    }
    hiddenElements.clear();
  }

  /**
   * Update module state from the resolved MuffleProfile.
   * @param {any} profile
   */
  function update(profile) {
    const shouldEnable = Boolean(profile?.enabled && profile?.clearClutter);
    if (shouldEnable === active) {
      if (active && document.body) scan(document.body);
      return;
    }
    active = shouldEnable;
    if (active) {
      if (document.body) scan(document.body);
    } else {
      revertAll();
    }
  }

  /** @type {any} */ (globalThis).MuffleClutter = {
    update,
    scan,
    isClutterCandidate,
    isActive: () => active
  };
})();
