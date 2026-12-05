/**
 * Muffle Clutter module:
 * - Clear Clutter: conservative, reversible suppression of
 *   - sticky/fixed chat bubbles, cookie banners, promo and newsletter bars
 *   - push-notification "soft ask" prompts
 *   - floating mini video players that follow you down the page
 *   - pop-ups and full-screen overlays that open without a click
 *     (page scrolling is unlocked while one is hidden)
 * - Quiet Ads: ads are faded and desaturated in place rather than removed,
 *   so layouts never jump and sites don't break.
 * - Never hides <main>, <article>, <nav>, or anything the user just opened.
 */
(() => {
  let clutterActive = false;
  let adsActive = false;

  /** @type {Set<HTMLElement>} */
  const hiddenElements = new Set();
  /** @type {Set<HTMLElement>} */
  const hiddenModals = new Set();
  /** @type {Set<HTMLElement>} */
  const quietedAds = new Set();

  const CLUTTER_PATTERN =
    /\b(cookie|consent|gdpr|ccpa|onetrust|cookiebot|intercom|drift|zendesk|hubspot|crisp|tawk|livechat|chat-widget|chatbot|newsletter|subscribe-bar|promo-bar|announcement-bar|sticky-banner|floating-cta|onesignal|pushengage|webpush|push-notification|push-prompt|notification-prompt|subscribe-prompt|sticky-video|floating-player|floating-video|video-float|mini-player|miniplayer|jw-flag-floating)\b/i;

  /** Words that mark a large fixed layer as a pop-up rather than page chrome. */
  const MODAL_PATTERN =
    /\b(modal|popup|pop-up|overlay|newsletter|subscribe|signup|sign-up|lightbox|interstitial|exit-intent|backdrop|welcome-mat|promo)\b/i;

  const CANDIDATE_SELECTOR =
    'div, aside, section, footer, [role="dialog"], [role="alertdialog"], [role="banner"], [role="complementary"], dialog';

  const AD_SELECTOR = [
    "ins.adsbygoogle",
    '[id^="google_ads_iframe"]',
    '[id^="div-gpt-ad"]',
    "[data-google-query-id]",
    "[data-ad-slot]",
    "[data-ad-unit]",
    "[data-adunit]",
    '[aria-label="advertisement" i]',
    '[aria-label="sponsored" i]',
    'iframe[src*="doubleclick.net"]',
    'iframe[src*="googlesyndication.com"]',
    'iframe[src*="amazon-adsystem.com"]',
    'iframe[src*="adnxs.com"]',
    '[id^="taboola-"]',
    ".trc_related_container",
    ".OUTBRAIN",
    ".advertisement",
    ".ad-slot",
    ".ad-container",
    ".ad-wrapper",
    ".ad-unit",
    ".adsbox",
    ".sponsored-ad"
  ].join(", ");

  /**
   * True while the user has just clicked, tapped or pressed a key: whatever
   * appears now is something they asked for.
   * @returns {boolean}
   */
  function hasUserGesture() {
    const activation = /** @type {any} */ (globalThis.navigator)?.userActivation;
    return Boolean(activation?.isActive);
  }

  /**
   * Text Muffle matches clutter patterns against.
   * @param {HTMLElement} el
   * @returns {string}
   */
  function describe(el) {
    return `${el.id} ${typeof el.className === "string" ? el.className : ""} ${el.getAttribute("aria-label") || ""}`;
  }

  /**
   * Shared guards: element is visible, pinned, and not primary content.
   * @param {HTMLElement} el
   * @returns {{ style: CSSStyleDeclaration, rect: DOMRect, areaRatio: number, vh: number } | null}
   */
  function pinnedInfo(el) {
    if (!el || !el.isConnected) return null;
    if (el.id === "muffle-visual-overlay" || el.hasAttribute("data-muffle-hidden")) return null;
    if (el.hasAttribute("data-muffle-ui")) return null;

    const tag = el.tagName;
    if (tag === "HTML" || tag === "BODY" || tag === "MAIN" || tag === "ARTICLE" || tag === "NAV") {
      return null;
    }
    // Never hide containers that hold primary content or navigation.
    if (el.querySelector("main, article, nav")) return null;

    const style = globalThis.getComputedStyle?.(el);
    if (!style) return null;
    if (style.display === "none" || style.visibility === "hidden") return null;
    if (style.position !== "fixed" && style.position !== "sticky") return null;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const vw = globalThis.innerWidth || 1280;
    const vh = globalThis.innerHeight || 800;
    return { style, rect, areaRatio: (rect.width * rect.height) / (vw * vh), vh };
  }

  /**
   * Check whether an element is small, pinned clutter that is safe to hide.
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  function isClutterCandidate(el) {
    const info = pinnedInfo(el);
    if (!info) return false;
    // Conservative guard: large layers are handled by isPopupCandidate.
    if (info.areaRatio > 0.45) return false;

    if (CLUTTER_PATTERN.test(describe(el))) return true;

    if (info.style.position !== "fixed") return false;

    // Small fixed corner floating widget (e.g. unlabeled chat/help bubble).
    if (info.rect.width <= 120 && info.rect.height <= 120 && info.rect.bottom >= info.vh - 160) {
      return true;
    }

    // Floating video player that appeared on its own.
    if (!hasUserGesture() && el.querySelector("video, iframe[src*='youtube'], iframe[src*='vimeo'], iframe[src*='player']")) {
      return true;
    }

    return false;
  }

  /**
   * Check whether an element is a pop-up or full-screen overlay that opened
   * without the user asking for it.
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  function isPopupCandidate(el) {
    if (hasUserGesture()) return false;
    const info = pinnedInfo(el);
    if (!info || info.style.position !== "fixed") return false;
    if (info.areaRatio <= 0.45) return false;
    const isDialog =
      el.getAttribute("aria-modal") === "true" ||
      el.getAttribute("role") === "dialog" ||
      el.getAttribute("role") === "alertdialog" ||
      el.tagName === "DIALOG";
    return isDialog || MODAL_PATTERN.test(describe(el)) || CLUTTER_PATTERN.test(describe(el));
  }

  /**
   * Hide an element as clutter.
   * @param {HTMLElement} el
   * @param {boolean} isModal
   */
  function hide(el, isModal) {
    el.setAttribute("data-muffle-hidden", "true");
    hiddenElements.add(el);
    if (isModal) {
      hiddenModals.add(el);
      document.documentElement?.setAttribute("data-muffle-unlock-scroll", "true");
    }
  }

  /**
   * Fade one ad in place.
   * @param {HTMLElement} el
   */
  function quietAd(el) {
    if (quietedAds.has(el) || el.closest?.("[data-muffle-ad]")) return;
    el.setAttribute("data-muffle-ad", "true");
    quietedAds.add(el);
  }

  /**
   * Scan a root node for clutter, pop-ups and ads.
   * @param {ParentNode} root
   */
  function scan(root) {
    if (!root || !document.body) return;
    const canQuery = typeof root.querySelectorAll === "function";

    if (clutterActive) {
      /** @type {HTMLElement[]} */
      const candidates = [];
      if (root instanceof HTMLElement) candidates.push(root);
      if (canQuery) {
        root.querySelectorAll(CANDIDATE_SELECTOR).forEach((n) => candidates.push(/** @type {HTMLElement} */ (n)));
      }
      for (const el of candidates) {
        if (isClutterCandidate(el)) {
          hide(el, false);
        } else if (isPopupCandidate(el)) {
          hide(el, true);
        }
      }
      // Forget pop-ups the page removed, and unlock scrolling only while needed.
      for (const el of hiddenModals) {
        if (!el.isConnected) hiddenModals.delete(el);
      }
      if (hiddenModals.size === 0) {
        document.documentElement?.removeAttribute("data-muffle-unlock-scroll");
      }
    }

    if (adsActive && canQuery) {
      if (root instanceof HTMLElement && root.matches?.(AD_SELECTOR)) quietAd(root);
      root.querySelectorAll(AD_SELECTOR).forEach((n) => quietAd(/** @type {HTMLElement} */ (n)));
    }
  }

  /**
   * Restore suppressed clutter elements.
   */
  function revertClutter() {
    for (const el of hiddenElements) {
      el.removeAttribute("data-muffle-hidden");
    }
    hiddenElements.clear();
    hiddenModals.clear();
    document.documentElement?.removeAttribute("data-muffle-unlock-scroll");
  }

  /**
   * Restore faded ads.
   */
  function revertAds() {
    for (const el of quietedAds) {
      el.removeAttribute("data-muffle-ad");
    }
    quietedAds.clear();
  }

  /**
   * Update module state from the resolved MuffleProfile.
   * @param {any} profile
   */
  function update(profile) {
    const nextClutter = Boolean(profile?.enabled && profile?.clearClutter);
    const nextAds = Boolean(profile?.enabled && profile?.quietAds);
    if (!nextClutter && clutterActive) revertClutter();
    if (!nextAds && adsActive) revertAds();
    clutterActive = nextClutter;
    adsActive = nextAds;
    if ((clutterActive || adsActive) && document.body) scan(document.body);
  }

  /** @type {any} */ (globalThis).MuffleClutter = {
    update,
    scan,
    isClutterCandidate,
    isPopupCandidate,
    isActive: () => clutterActive || adsActive,
    count: () => hiddenElements.size,
    countAds: () => quietedAds.size
  };
})();
