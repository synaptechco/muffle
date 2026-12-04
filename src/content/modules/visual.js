/**
 * Muffle Visual module:
 * - Creates a non-destructive, pointer-events-none fixed backdrop-filter overlay
 *   on <html> so position: fixed page elements are never broken.
 * - Cleanly removes the overlay when disabled.
 */
(() => {
  const OVERLAY_ID = "muffle-visual-overlay";

  /**
   * Ensure or remove the visual softening overlay element on <html>.
   * @param {any} profile
   */
  function update(profile) {
    const root = document.documentElement;
    if (!root) return;

    const shouldEnable = Boolean(profile?.enabled && profile?.softenVisuals?.enabled);
    const existing = document.getElementById(OVERLAY_ID);

    if (!shouldEnable) {
      if (existing) {
        existing.remove();
      }
      return;
    }

    if (!existing) {
      const overlay = document.createElement("div");
      overlay.id = OVERLAY_ID;
      overlay.setAttribute("aria-hidden", "true");
      root.appendChild(overlay);
    }
  }

  /** @type {any} */ (globalThis).MuffleVisual = {
    OVERLAY_ID,
    update
  };
})();
