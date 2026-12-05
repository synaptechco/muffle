/**
 * Muffle Reading module:
 * - Easier Reading: a plain system font with roomier line, letter and word
 *   spacing on body text (pure CSS, gated by html[data-muffle-reading]).
 * - Quiet Images: large images, videos and canvases are dimmed and greyed
 *   until the pointer rests on them. Small images (icons, logos, avatars)
 *   are left alone so the interface still reads clearly.
 */
(() => {
  let imagesActive = false;

  /** Smallest rendered size that counts as a "large" image. */
  const MIN_SIZE = 96;
  const ATTR = "data-muffle-quiet-img";

  /** @type {Set<Element>} */
  const quieted = new Set();
  /** @type {WeakSet<HTMLImageElement>} */
  const waiting = new WeakSet();

  /**
   * Mark one media element if it is large enough.
   * @param {Element} el
   */
  function consider(el) {
    if (quieted.has(el) || el.closest?.("[data-muffle-ui]")) return;
    const rect = el.getBoundingClientRect();
    if (rect.width >= MIN_SIZE && rect.height >= MIN_SIZE) {
      el.setAttribute(ATTR, "true");
      quieted.add(el);
      return;
    }
    // Not laid out yet: look again once the image has loaded.
    if (el instanceof HTMLImageElement && !el.complete && !waiting.has(el)) {
      waiting.add(el);
      el.addEventListener(
        "load",
        () => {
          waiting.delete(el);
          if (imagesActive) consider(el);
        },
        { once: true }
      );
    }
  }

  /**
   * Scan a subtree for large media.
   * @param {ParentNode} root
   */
  function scan(root) {
    if (!imagesActive || !root) return;
    if (root instanceof Element && root.matches?.("img, video, canvas")) consider(root);
    if (typeof root.querySelectorAll === "function") {
      root.querySelectorAll("img, video, canvas").forEach(consider);
    }
  }

  /**
   * Remove every dimming mark.
   */
  function revertImages() {
    for (const el of quieted) el.removeAttribute(ATTR);
    quieted.clear();
  }

  /**
   * Update module state from the resolved MuffleProfile.
   * @param {any} profile
   */
  function update(profile) {
    const next = Boolean(profile?.enabled && profile?.quietImages);
    if (!next && imagesActive) revertImages();
    imagesActive = next;
    if (imagesActive && document.body) scan(document.body);
  }

  /** @type {any} */ (globalThis).MuffleReading = {
    update,
    scan,
    isActive: () => imagesActive,
    prune: () => /** @type {any} */ (globalThis).MuffleDefaults?.dropDisconnected(quieted),
    count: () => quieted.size
  };
})();
