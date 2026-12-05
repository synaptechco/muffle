/**
 * Muffle Clutter module:
 * - Clear Clutter: conservative, reversible suppression of
 *   - sticky/fixed chat bubbles, cookie banners, promo and newsletter bars
 *   - push-notification "soft ask" prompts
 *   - floating mini video players that follow you down the page
 *   - pop-ups and full-screen overlays that open without a click
 *     (page scrolling is unlocked while one is hidden)
 *   Pinned layers are checked when added and by a once-a-second sweep of the
 *   viewport edges, since pages often make a player float long after adding it.
 * - Quiet Ads: ads are faded and desaturated in place rather than removed,
 *   so layouts never jump and sites don't break. Known ad markup plus any
 *   element whose id or class names it an ad slot ("adHolder", "dmg-ads").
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
   * Whole words in an id or class name that mark an ad slot, on sites whose
   * own ad stack the selector list above doesn't know ("adHolder",
   * "dmg-ads", "sidebar_advert"). Matched as words, never substrings, so
   * "header", "download" and "shadow" are safe.
   */
  const AD_WORDS = new Set([
    "ad",
    "ads",
    "advert",
    "adverts",
    "advertisement",
    "advertising",
    "adholder",
    "adslot",
    "adunit",
    "adcontainer",
    "adwrapper",
    "adbox",
    "sponsored"
  ]);
  /** Cheap pre-filter before the word check. */
  const AD_HINT_SELECTOR = '[id*="ad" i], [class*="ad" i], [id*="sponsor" i], [class*="sponsor" i]';

  /**
   * Split an id or class string into lowercase words: camelCase, dashes,
   * underscores and spaces all separate words.
   * @param {string} text
   * @returns {string[]}
   */
  function words(text) {
    return text
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
  }

  /**
   * True for an element whose own id or class names it as an ad slot.
   * Page-sized wrappers and anything holding primary content are never ads.
   * @param {Element} el
   * @returns {boolean}
   */
  function isNamedAd(el) {
    const tag = el.tagName;
    if (tag === "HTML" || tag === "BODY" || tag === "MAIN" || tag === "ARTICLE" || tag === "NAV") return false;
    const cls = typeof el.className === "string" ? el.className : "";
    if (!words(`${el.id || ""} ${cls}`).some((w) => AD_WORDS.has(w))) return false;
    if (el.querySelector?.("main, article, nav, h1")) return false;
    const rect = el.getBoundingClientRect?.();
    if (rect) {
      const vw = globalThis.innerWidth || 1280;
      const vh = globalThis.innerHeight || 800;
      if ((rect.width * rect.height) / (vw * vh) > 0.6) return false;
    }
    return true;
  }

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
    if (!hasUserGesture() && el.querySelector("video, iframe[src*='youtube'], iframe[src*='vimeo'], iframe[src*='player'], iframe[src*='imasdk']")) {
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
    if (quietedAds.has(el) || el.closest?.("[data-muffle-ad], [data-muffle-ui]")) return;
    // An outer slot found after its inner frame: fade once, count once.
    el.querySelectorAll?.("[data-muffle-ad]").forEach((inner) => {
      inner.removeAttribute("data-muffle-ad");
      quietedAds.delete(/** @type {HTMLElement} */ (inner));
    });
    el.setAttribute("data-muffle-ad", "true");
    quietedAds.add(el);
  }

  /**
   * Points along the viewport edges where floating players, chat bubbles and
   * sticky bars sit. Fractions of the viewport, from the bottom-right corner.
   */
  const SWEEP_POINTS = Object.freeze([
    [1, 1], [0.9, 0.85], [0.5, 1], [0, 1], [0.1, 0.85], [1, 0.5], [0, 0.5], [0.5, 0.5]
  ]);

  /**
   * Look at what is pinned over the viewport edges right now. Pages often add
   * a player or bar early and make it float later with a class change, which
   * no added-node scan sees; this catches it whenever it appears.
   */
  function sweepViewport() {
    if (!clutterActive || !document.body || typeof document.elementsFromPoint !== "function") return;
    if (document.visibilityState === "hidden") return;
    const vw = globalThis.innerWidth || 1280;
    const vh = globalThis.innerHeight || 800;
    /** @type {Set<Element>} */
    const seen = new Set();
    for (const [fx, fy] of SWEEP_POINTS) {
      const x = Math.min(vw - 8, Math.max(8, fx * vw));
      const y = Math.min(vh - 8, Math.max(8, fy * vh));
      const hit = document.elementsFromPoint(x, y)[0];
      // Pinned ancestors of the topmost element, outermost first.
      /** @type {HTMLElement[]} */
      const pinned = [];
      for (let el = hit; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        if (seen.has(el)) break;
        seen.add(el);
        const pos = globalThis.getComputedStyle?.(el).position;
        if (pos === "fixed" || pos === "sticky") pinned.unshift(/** @type {HTMLElement} */ (el));
      }
      for (const el of pinned) {
        if (isClutterCandidate(el)) {
          hide(el, false);
          break;
        }
        if (isPopupCandidate(el)) {
          hide(el, true);
          break;
        }
      }
    }
  }

  /** @type {ReturnType<typeof setInterval> | null} */
  let sweepTimer = null;
  /** @param {boolean} on */
  function setSweeping(on) {
    // Floating players and bars live in the top page, not inside ad frames.
    // top vs self, as the picker does: in Firefox globalThis is a sandbox, not the window.
    const isTop = globalThis.top === undefined || globalThis.top === globalThis.self;
    if (on && isTop && !sweepTimer && typeof setInterval === "function") {
      sweepTimer = setInterval(sweepViewport, 1000);
    } else if (!on && sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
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
      if (root instanceof HTMLElement && root !== document.body && isNamedAd(root)) quietAd(root);
      root.querySelectorAll(AD_HINT_SELECTOR).forEach((n) => {
        if (isNamedAd(n)) quietAd(/** @type {HTMLElement} */ (n));
      });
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
    setSweeping(clutterActive);
    if ((clutterActive || adsActive) && document.body) scan(document.body);
    sweepViewport();
  }

  /** @type {any} */ (globalThis).MuffleClutter = {
    update,
    scan,
    isClutterCandidate,
    isPopupCandidate,
    isNamedAd,
    sweepViewport,
    isActive: () => clutterActive || adsActive,
    count: () => hiddenElements.size,
    countAds
  };

  /**
   * Ads the reader can actually see. Empty slots and "Advertisement" label
   * strips stay faded but aren't counted, so the tally isn't inflated.
   * @returns {number}
   */
  function countAds() {
    let n = 0;
    for (const el of quietedAds) {
      if (!el.isConnected) {
        quietedAds.delete(el);
        continue;
      }
      const rect = el.getBoundingClientRect?.();
      if (!rect || (rect.width >= 20 && rect.height >= 20)) n++;
    }
    return n;
  };
})();
