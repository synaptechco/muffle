/**
 * Muffle Motion module:
 * - Blocks <video autoplay> and pauses auto-playing videos
 * - Freezes animated GIFs onto a CORS-safe <canvas> frame
 * - Cleanly reversible without page reload
 */
(() => {
  let active = false;

  /** @type {WeakMap<HTMLVideoElement, { hadAutoplay: boolean }>} */
  const trackedVideos = new WeakMap();
  /** @type {Set<HTMLVideoElement>} */
  const activeVideos = new Set();

  /** @type {Map<HTMLImageElement, HTMLCanvasElement>} */
  const frozenGifs = new Map();
  /** @type {WeakSet<HTMLImageElement>} */
  const pendingGifs = new WeakSet();

  /**
   * Check if an <img> URL points to a GIF.
   * @param {HTMLImageElement} img
   * @returns {boolean}
   */
  function isGifImage(img) {
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (!src) return false;
    if (src.startsWith("data:image/gif")) return true;
    try {
      const pathname = new URL(src, globalThis.location?.href || "https://localhost").pathname;
      return /\.gif$/i.test(pathname);
    } catch {
      return /\.gif(\?|#|$)/i.test(src);
    }
  }

  /**
   * Freeze a single loaded GIF <img> by inserting a static <canvas> sibling.
   * @param {HTMLImageElement} img
   */
  function freezeGif(img) {
    if (!active || frozenGifs.has(img) || !img.isConnected) return;
    if (!img.naturalWidth || !img.naturalHeight) return;

    try {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.setAttribute("data-muffle-gif-canvas", "true");
      if (img.className) {
        canvas.className = img.className;
      }
      if (img.style.cssText) {
        canvas.style.cssText = img.style.cssText;
      }
      const computed = globalThis.getComputedStyle?.(img);
      if (computed) {
        if (!canvas.style.width && computed.width && computed.width !== "auto") {
          canvas.style.width = computed.width;
        }
        if (!canvas.style.height && computed.height && computed.height !== "auto") {
          canvas.style.height = computed.height;
        }
      }
      const alt = img.getAttribute("alt");
      if (alt) {
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", alt);
      } else {
        canvas.setAttribute("aria-hidden", "true");
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      // drawImage works even on cross-origin images without CORS headers.
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      img.parentNode?.insertBefore(canvas, img.nextSibling);
      img.setAttribute("data-muffle-gif-source", "true");
      frozenGifs.set(img, canvas);
    } catch {
      // Ignore broken or unrenderable images.
    }
  }

  /**
   * Schedule or immediately freeze a GIF <img>.
   * @param {HTMLImageElement} img
   */
  function processImage(img) {
    if (!active || frozenGifs.has(img) || !isGifImage(img)) return;
    if (img.complete && img.naturalWidth > 0) {
      freezeGif(img);
    } else if (!pendingGifs.has(img)) {
      pendingGifs.add(img);
      img.addEventListener(
        "load",
        () => {
          if (active) freezeGif(img);
        },
        { once: true }
      );
    }
  }

  /**
   * Suppress autoplay on a <video> element and pause it if auto-playing.
   * @param {HTMLVideoElement} video
   */
  function processVideo(video) {
    if (!active) return;
    const hadAutoplay = video.autoplay || video.hasAttribute("autoplay");
    if (!trackedVideos.has(video)) {
      trackedVideos.set(video, { hadAutoplay });
      activeVideos.add(video);
    }
    if (hadAutoplay) {
      video.autoplay = false;
      video.removeAttribute("autoplay");
      if (!video.paused) {
        try {
          video.pause();
        } catch {
          // Ignore media pause errors.
        }
      }
    }
  }

  /**
   * Scan a root node (document or newly added subtree) for videos and GIFs.
   * @param {ParentNode} root
   */
  function scan(root) {
    if (!active || !root) return;
    if (root instanceof HTMLVideoElement) {
      processVideo(root);
    } else if (root instanceof HTMLImageElement) {
      processImage(root);
    }

    if (typeof root.querySelectorAll === "function") {
      root.querySelectorAll("video").forEach((v) => processVideo(/** @type {HTMLVideoElement} */ (v)));
      root.querySelectorAll("img").forEach((img) => processImage(/** @type {HTMLImageElement} */ (img)));
    }
  }

  /**
   * Revert all frozen GIFs and restored autoplay attributes.
   */
  function revertAll() {
    for (const [img, canvas] of frozenGifs.entries()) {
      canvas.remove();
      img.removeAttribute("data-muffle-gif-source");
    }
    frozenGifs.clear();

    for (const video of activeVideos) {
      const meta = trackedVideos.get(video);
      if (meta?.hadAutoplay) {
        video.setAttribute("autoplay", "");
        video.autoplay = true;
      }
      trackedVideos.delete(video);
    }
    activeVideos.clear();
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
    if (active) {
      scan(document.body || document.documentElement);
    } else {
      revertAll();
    }
  }

  /** @type {any} */ (globalThis).MuffleMotion = {
    update,
    scan,
    isActive: () => active
  };
})();
