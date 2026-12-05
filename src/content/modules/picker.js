/**
 * Muffle Picker module (top frame only):
 * - "Hide something": the user points at any part of the page and clicks to
 *   hide it on this site from now on. ↑/↓ grows or shrinks the selection,
 *   Esc cancels. Hidden parts are remembered per site and can be restored
 *   from the popup or with Undo.
 * - A small, quiet toast for confirmations (shortcut toggles, Undo).
 *
 * All UI lives in a closed shadow root so page styles can't reach it and it
 * can't disturb the page. Nothing animates beyond a short opacity fade, and
 * that is dropped under prefers-reduced-motion.
 */
(() => {
  const HIDDEN_STYLE_ID = "muffle-user-hidden";
  const isTopFrame = globalThis.top === globalThis.self;

  /** @type {HTMLElement | null} */
  let host = null;
  /** @type {ShadowRoot | null} */
  let shadow = null;
  let picking = false;
  /** @type {Element | null} */
  let target = null;
  /** @type {Element[]} */
  let shrinkStack = [];
  /** @type {ReturnType<typeof setTimeout> | null} */
  let toastTimer = null;

  /** @type {((selector: string) => void) | null} */
  let onPick = null;
  /** @type {((selector: string) => void) | null} */
  let onUndo = null;

  const UI_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .ui {
      --surface: rgba(255, 255, 255, 0.94);
      --text: #1d1d1f;
      --muted: #5f5f64;
      --accent: #3d7a68;
      --accent-soft: rgba(61, 122, 104, 0.14);
      --shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.08), 0 2px 6px rgba(0, 0, 0, 0.08), 0 12px 32px -8px rgba(0, 0, 0, 0.22);
      font: 500 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
      -webkit-font-smoothing: antialiased;
      color: var(--text);
    }
    @media (prefers-color-scheme: dark) {
      .ui {
        --surface: rgba(32, 32, 34, 0.94);
        --text: #ececee;
        --muted: #a5a5aa;
        --accent: #5ba18c;
        --accent-soft: rgba(91, 161, 140, 0.2);
        --shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.08), 0 12px 32px -8px rgba(0, 0, 0, 0.6);
      }
    }
    .box {
      position: fixed;
      pointer-events: none;
      border-radius: 6px;
      outline: 2px solid var(--accent);
      outline-offset: -1px;
      background: var(--accent-soft);
      display: none;
    }
    .tag {
      position: fixed;
      pointer-events: none;
      padding: 2px 7px;
      border-radius: 6px;
      background: var(--accent);
      color: #fff;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.01em;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      display: none;
    }
    .bar, .toast {
      position: fixed;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      align-items: center;
      gap: 12px;
      max-width: calc(100vw - 24px);
      padding: 8px 8px 8px 16px;
      border-radius: 14px;
      background: var(--surface);
      box-shadow: var(--shadow);
      -webkit-backdrop-filter: blur(20px) saturate(160%);
      backdrop-filter: blur(20px) saturate(160%);
      transition: opacity 160ms ease-out;
    }
    .bar { top: 16px; }
    .toast { bottom: 24px; opacity: 0; pointer-events: none; padding-right: 16px; }
    .toast.has-action { padding-right: 8px; }
    .toast.is-shown { opacity: 1; pointer-events: auto; }
    .text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .title { font-weight: 600; letter-spacing: -0.003em; }
    .hint { font-size: 11.5px; color: var(--muted); letter-spacing: 0.01em; }
    kbd {
      font: inherit;
      font-variant-numeric: tabular-nums;
      padding: 0 4px;
      border-radius: 4px;
      background: rgba(127, 127, 127, 0.16);
    }
    button {
      all: unset;
      position: relative;
      flex: none;
      padding: 6px 12px;
      border-radius: 8px;
      font-weight: 600;
      color: var(--accent);
      cursor: pointer;
      transition: background-color 100ms ease-out, transform 100ms ease-out;
    }
    button::after { content: ""; position: absolute; inset: -6px -2px; }
    button:hover { background: var(--accent-soft); }
    button:active { transform: scale(0.96); }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) {
      .bar, .toast, button { transition: none; }
      button:active { transform: none; }
    }
    @media (prefers-reduced-transparency: reduce) {
      .ui { --surface: #fff; }
      .bar, .toast { -webkit-backdrop-filter: none; backdrop-filter: none; }
    }
    @media (prefers-reduced-transparency: reduce) and (prefers-color-scheme: dark) {
      .ui { --surface: #202022; }
    }
  `;

  /**
   * Create the shadow-DOM host on first use.
   * @returns {ShadowRoot}
   */
  function ensureUi() {
    if (shadow && host?.isConnected) return shadow;
    host = document.createElement("div");
    host.setAttribute("data-muffle-ui", "true");
    host.style.cssText =
      "all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;";
    shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `
      <style>${UI_CSS}</style>
      <div class="ui">
        <div class="box" part="box"></div>
        <div class="tag"></div>
        <div class="bar" hidden>
          <div class="text">
            <span class="title">Click what you want to hide</span>
            <span class="hint"><kbd>↑</kbd> <kbd>↓</kbd> grow or shrink · <kbd>Esc</kbd> cancel</span>
          </div>
          <button type="button" data-act="cancel">Cancel</button>
        </div>
        <div class="toast" role="status" aria-live="polite">
          <span class="toast-text"></span>
          <button type="button" data-act="undo" hidden>Undo</button>
        </div>
      </div>`;
    shadow.querySelector('[data-act="cancel"]')?.addEventListener("click", () => stopPicker());
    shadow.querySelector('[data-act="undo"]')?.addEventListener("click", () => {
      const btn = /** @type {HTMLElement} */ (shadow?.querySelector('[data-act="undo"]'));
      const selector = btn?.dataset.selector || "";
      hideToast();
      if (selector && onUndo) onUndo(selector);
    });
    /** @type {HTMLElement} */ (shadow.querySelector(".bar")).style.pointerEvents = "auto";
    (document.documentElement || document.body).appendChild(host);
    return shadow;
  }

  /**
   * @template {Element} T
   * @param {string} sel
   * @returns {T}
   */
  function q(sel) {
    return /** @type {T} */ (ensureUi().querySelector(sel));
  }

  // ---------- Toast ----------

  function hideToast() {
    if (!shadow) return;
    q(".toast").classList.remove("is-shown");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
  }

  /**
   * Show a short message near the bottom of the page.
   * @param {string} message
   * @param {{ undoSelector?: string }} [opts]
   */
  function toast(message, opts = {}) {
    if (!isTopFrame) return;
    q(".toast-text").textContent = message;
    const undo = /** @type {HTMLButtonElement} */ (q('[data-act="undo"]'));
    undo.hidden = !opts.undoSelector;
    undo.dataset.selector = opts.undoSelector || "";
    const box = q(".toast");
    box.classList.toggle("has-action", Boolean(opts.undoSelector));
    box.classList.add("is-shown");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, opts.undoSelector ? 6000 : 2600);
  }

  // ---------- Selector ----------

  /**
   * Escape an identifier for use in a CSS selector.
   * @param {string} value
   * @returns {string}
   */
  function esc(value) {
    const css = /** @type {any} */ (globalThis).CSS;
    return css?.escape ? css.escape(value) : value.replace(/[^\w-]/g, "\\$&");
  }

  /**
   * A stable-enough CSS selector for an element: a unique id when there is
   * one, otherwise a tag:nth-of-type path. The path always runs up to that id
   * or to <body>; a shorter one could match the same shape elsewhere and
   * hide parts the user never picked.
   * @param {Element} el
   * @returns {string}
   */
  function selectorFor(el) {
    /** @type {string[]} */
    const parts = [];
    /** @type {Element | null} */
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur === document.body || cur === document.documentElement) {
        parts.unshift(cur.tagName.toLowerCase());
        break;
      }
      if (cur.id && /^[A-Za-z][\w-]*$/.test(cur.id)) {
        const idSel = `#${esc(cur.id)}`;
        try {
          if (document.querySelectorAll(idSel).length === 1) {
            parts.unshift(idSel);
            break;
          }
        } catch {
          // Fall through to a positional selector.
        }
      }
      let part = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const tag = cur.tagName;
        const same = [...parent.children].filter((c) => c.tagName === tag);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(" > ");
  }

  // ---------- Hidden-element stylesheet ----------

  /**
   * Hide the given selectors with Muffle's own stylesheet.
   * @param {string[]} selectors
   */
  function applyHidden(selectors) {
    const valid = selectors.filter((sel) => {
      try {
        document.querySelector(sel);
        return true;
      } catch {
        return false;
      }
    });
    let style = document.getElementById(HIDDEN_STYLE_ID);
    if (valid.length === 0) {
      style?.remove();
      return;
    }
    if (!style) {
      style = document.createElement("style");
      style.id = HIDDEN_STYLE_ID;
      style.setAttribute("data-muffle-ui", "true");
      (document.head || document.documentElement).appendChild(style);
    }
    style.textContent = valid.map((sel) => `${sel} { display: none !important; }`).join("\n");
  }

  // ---------- Picking ----------

  /**
   * Draw the highlight around the current target.
   */
  function drawTarget() {
    const box = q(".box");
    const tag = q(".tag");
    if (!target) {
      /** @type {HTMLElement} */ (box).style.display = "none";
      /** @type {HTMLElement} */ (tag).style.display = "none";
      return;
    }
    const r = target.getBoundingClientRect();
    Object.assign(/** @type {HTMLElement} */ (box).style, {
      display: "block",
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`
    });
    tag.textContent = `${target.tagName.toLowerCase()} · ${Math.round(r.width)}×${Math.round(r.height)}`;
    Object.assign(/** @type {HTMLElement} */ (tag).style, {
      display: "block",
      left: `${Math.max(4, r.left)}px`,
      top: `${r.top > 28 ? r.top - 24 : Math.min(r.bottom + 4, (globalThis.innerHeight || 800) - 24)}px`
    });
  }

  /**
   * Whether an event came from Muffle's own UI.
   * @param {Event} e
   * @returns {boolean}
   */
  function fromUi(e) {
    return Boolean(host && e.composedPath?.().includes(host));
  }

  /** @param {MouseEvent} e */
  function onMove(e) {
    if (fromUi(e)) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === host || el === document.documentElement || el === document.body) return;
    if (el !== target) {
      target = el;
      shrinkStack = [];
      drawTarget();
    }
  }

  /** @param {Event} e */
  function swallow(e) {
    if (fromUi(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  /** @param {MouseEvent} e */
  function onClick(e) {
    if (fromUi(e)) return;
    swallow(e);
    const chosen = target;
    stopPicker();
    if (!chosen) return;
    const selector = selectorFor(chosen);
    if (onPick) onPick(selector);
  }

  /** @param {KeyboardEvent} e */
  function onKey(e) {
    if (e.key === "Escape") {
      swallow(e);
      stopPicker();
      return;
    }
    if (!target) return;
    if (e.key === "ArrowUp") {
      swallow(e);
      const parent = target.parentElement;
      if (parent && parent !== document.body && parent !== document.documentElement) {
        shrinkStack.push(target);
        target = parent;
        drawTarget();
      }
    } else if (e.key === "ArrowDown") {
      swallow(e);
      const child = shrinkStack.pop();
      if (child) {
        target = child;
        drawTarget();
      }
    } else if (e.key === "Enter") {
      swallow(e);
      const chosen = target;
      stopPicker();
      if (chosen && onPick) onPick(selectorFor(chosen));
    }
  }

  const SWALLOWED = ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "contextmenu", "auxclick"];

  /**
   * Enter pick mode.
   */
  function startPicker() {
    if (!isTopFrame || picking) return;
    picking = true;
    hideToast();
    const bar = /** @type {HTMLElement} */ (q(".bar"));
    bar.hidden = false;
    globalThis.addEventListener("mousemove", onMove, true);
    globalThis.addEventListener("click", onClick, true);
    globalThis.addEventListener("keydown", onKey, true);
    for (const type of SWALLOWED) globalThis.addEventListener(type, swallow, true);
    globalThis.addEventListener("scroll", drawTarget, true);
    document.documentElement?.style.setProperty("cursor", "crosshair", "important");
  }

  /**
   * Leave pick mode without hiding anything.
   */
  function stopPicker() {
    if (!picking) return;
    picking = false;
    target = null;
    shrinkStack = [];
    drawTarget();
    /** @type {HTMLElement} */ (q(".bar")).hidden = true;
    globalThis.removeEventListener("mousemove", onMove, true);
    globalThis.removeEventListener("click", onClick, true);
    globalThis.removeEventListener("keydown", onKey, true);
    for (const type of SWALLOWED) globalThis.removeEventListener(type, swallow, true);
    globalThis.removeEventListener("scroll", drawTarget, true);
    document.documentElement?.style.removeProperty("cursor");
  }

  /**
   * Register what happens when the user picks or undoes.
   * @param {{ pick: (selector: string) => void, undo: (selector: string) => void }} handlers
   */
  function setHandlers(handlers) {
    onPick = handlers.pick;
    onUndo = handlers.undo;
  }

  /** @type {any} */ (globalThis).MufflePicker = {
    isTopFrame,
    applyHidden,
    selectorFor,
    startPicker,
    stopPicker,
    setHandlers,
    toast
  };
})();
