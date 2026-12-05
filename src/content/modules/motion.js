/**
 * Muffle Motion module:
 * - Blocks <video autoplay> and pauses videos that start without a user gesture
 *   (autoplay attributes and script-driven play() calls alike)
 * - Freezes animated GIFs/APNGs onto a CORS-safe <canvas> frame, including
 *   lazy-loaded images whose src is swapped in later
 * - Pauses animations CSS cannot reach: Web Animations API, SVG SMIL, <marquee>
 * - Cleanly reversible without page reload
 */
(() => {
  const shared = /** @type {any} */ (globalThis).MuffleDefaults;
  let active = false;

  /** @type {WeakMap<HTMLVideoElement, { hadAutoplay: boolean }>} */
  const trackedVideos = new WeakMap();
  /** @type {Set<HTMLVideoElement>} */
  const activeVideos = new Set();
  /** @type {Set<HTMLVideoElement>} */
  const pausedVideos = new Set();

  /** @type {Map<HTMLImageElement, { canvas: HTMLCanvasElement, src: string }>} */
  const frozenGifs = new Map();
  /** @type {WeakSet<HTMLImageElement>} */
  const pendingGifs = new WeakSet();

  /** @type {Set<Animation>} */
  const pausedAnimations = new Set();
  /** @type {Set<SVGSVGElement>} */
  const pausedSvgs = new Set();
  /** @type {Set<HTMLElement>} */
  const stoppedMarquees = new Set();

  /**
   * Current source URL of an <img>.
   * @param {HTMLImageElement} img
   * @returns {string}
   */
  function imageSrc(img) {
    return img.currentSrc || img.getAttribute("src") || "";
  }

  /**
   * Check if an <img> URL points to a (potentially) animated GIF or APNG.
   * @param {HTMLImageElement} img
   * @returns {boolean}
   */
  function isGifImage(img) {
    const src = imageSrc(img);
    if (!src) return false;
    if (/^data:image\/(gif|apng)/i.test(src)) return true;
    try {
      const pathname = new URL(src, globalThis.location?.href || "https://localhost").pathname;
      return /\.(gif|apng)$/i.test(pathname);
    } catch {
      return /\.(gif|apng)(\?|#|$)/i.test(src);
    }
  }

  /**
   * Remove a frozen GIF's canvas and show the original image again.
   * @param {HTMLImageElement} img
   */
  function unfreezeGif(img) {
    const entry = frozenGifs.get(img);
    if (!entry) return;
    entry.canvas.remove();
    img.removeAttribute("data-muffle-gif-source");
    frozenGifs.delete(img);
  }

  /**
   * Freeze a single loaded GIF <img> by inserting a static <canvas> sibling.
   * @param {HTMLImageElement} img
   */
  function freezeGif(img) {
    if (!active || frozenGifs.has(img) || !img.isConnected) return;
    if (!img.naturalWidth || !img.naturalHeight) return;
    // A GIF in an editor: a canvas added here would be saved with the post.
    if (img.isContentEditable) return;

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
        if (computed.objectFit) {
          canvas.style.objectFit = computed.objectFit;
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
      frozenGifs.set(img, { canvas, src: imageSrc(img) });
    } catch {
      // Ignore broken or unrenderable images.
    }
  }

  /**
   * Schedule or immediately freeze a GIF <img>.
   * Re-freezes when the image's source has changed since it was frozen.
   * @param {HTMLImageElement} img
   */
  function processImage(img) {
    if (!active) return;
    const frozen = frozenGifs.get(img);
    if (frozen) {
      if (frozen.src === imageSrc(img)) return;
      unfreezeGif(img);
    }
    if (!isGifImage(img)) return;
    if (img.complete && img.naturalWidth > 0) {
      freezeGif(img);
    } else if (!pendingGifs.has(img)) {
      pendingGifs.add(img);
      img.addEventListener(
        "load",
        () => {
          pendingGifs.delete(img);
          if (active) processImage(img);
        },
        { once: true }
      );
    }
  }

  /**
   * Pause a video, ignoring media errors.
   * @param {HTMLVideoElement} video
   */
  function pauseVideo(video) {
    try {
      video.pause();
      pausedVideos.add(video);
    } catch {
      // Ignore media pause errors.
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
    }
    // Browsers only allow gesture-less playback when muted, so a playing muted
    // video found during a scan was almost certainly started automatically.
    if (!video.paused && (hadAutoplay || video.muted)) {
      pauseVideo(video);
    }
  }

  /**
   * Capture-phase "play" listener: stops script-driven autoplay (feeds, hover
   * previews, background hero videos) while leaving user-started playback alone.
   * @param {Event} event
   */
  function onMediaPlay(event) {
    if (!active) return;
    const target = event.target;
    if (!(target instanceof HTMLVideoElement)) return;
    if (shared.hasUserGesture()) {
      pausedVideos.delete(target);
      return;
    }
    processVideo(target);
    pauseVideo(target);
  }

  /**
   * Pause Web Animations API animations, which CSS rules cannot override.
   * CSS animations/transitions are already neutralized by rules.css.
   */
  function pauseScriptAnimations() {
    const doc = /** @type {any} */ (document);
    if (typeof doc.getAnimations !== "function") return;
    const g = /** @type {any} */ (globalThis);
    try {
      for (const anim of doc.getAnimations()) {
        if (g.CSSAnimation && anim instanceof g.CSSAnimation) continue;
        if (g.CSSTransition && anim instanceof g.CSSTransition) continue;
        if (anim.playState !== "running" || pausedAnimations.has(anim)) continue;
        anim.pause();
        pausedAnimations.add(anim);
      }
    } catch {
      // Ignore animations that cannot be paused.
    }
  }

  /**
   * Pause SVG SMIL animations and <marquee> scrolling within a root.
   * @param {ParentNode} root
   */
  function pauseLegacyAnimations(root) {
    if (typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll("svg").forEach((node) => {
      const svg = /** @type {any} */ (node);
      if (pausedSvgs.has(svg) || typeof svg.pauseAnimations !== "function") return;
      if (svg.animationsPaused?.()) return;
      if (!svg.querySelector("animate, animateTransform, animateMotion, set")) return;
      svg.pauseAnimations();
      pausedSvgs.add(svg);
    });
    root.querySelectorAll("marquee").forEach((node) => {
      const marquee = /** @type {any} */ (node);
      if (stoppedMarquees.has(marquee) || typeof marquee.stop !== "function") return;
      marquee.stop();
      stoppedMarquees.add(marquee);
    });
  }

  /**
   * Scan a root node (document or newly added/changed subtree) for moving content.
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
    pauseLegacyAnimations(root);
    pauseScriptAnimations();
  }

  /**
   * Revert all frozen GIFs, restored autoplay attributes, and paused animations.
   */
  function revertAll() {
    for (const img of [...frozenGifs.keys()]) {
      unfreezeGif(img);
    }

    for (const video of activeVideos) {
      const meta = trackedVideos.get(video);
      if (meta?.hadAutoplay) {
        video.setAttribute("autoplay", "");
        video.autoplay = true;
      }
      trackedVideos.delete(video);
    }
    activeVideos.clear();
    pausedVideos.clear();

    for (const anim of pausedAnimations) {
      try {
        if (anim.playState === "paused") anim.play();
      } catch {
        // Animation may have been cancelled by the page.
      }
    }
    pausedAnimations.clear();

    for (const svg of pausedSvgs) {
      svg.unpauseAnimations?.();
    }
    pausedSvgs.clear();

    for (const marquee of stoppedMarquees) {
      /** @type {any} */ (marquee).start?.();
    }
    stoppedMarquees.clear();
  }

  /**
   * Forget what the page removed. A GIF whose <img> is gone takes its canvas
   * with it, so no ghost picture stays behind and its bitmap is freed.
   */
  function prune() {
    shared.dropDisconnected(frozenGifs, (_img, entry) => entry.canvas.remove());
    shared.dropDisconnected(activeVideos);
    shared.dropDisconnected(pausedVideos);
    shared.dropDisconnected(pausedSvgs);
    shared.dropDisconnected(stoppedMarquees);
    for (const anim of pausedAnimations) {
      const target = /** @type {any} */ (anim.effect)?.target;
      if (anim.playState !== "paused" || target?.isConnected === false) {
        pausedAnimations.delete(anim);
      }
    }
  }

  /**
   * Attach or detach the document-level play listener.
   * @param {boolean} on
   */
  function setPlayListener(on) {
    if (typeof document.addEventListener !== "function") return;
    if (on) {
      document.addEventListener("play", onMediaPlay, true);
    } else {
      document.removeEventListener("play", onMediaPlay, true);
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
    setPlayListener(active);
    if (active) {
      scan(document.body || document.documentElement);
    } else {
      revertAll();
    }
  }

  /** @type {any} */ (globalThis).MuffleMotion = {
    update,
    scan,
    isActive: () => active,
    prune,
    count: () =>
      frozenGifs.size +
      pausedVideos.size +
      pausedAnimations.size +
      pausedSvgs.size +
      stoppedMarquees.size
  };
})();
