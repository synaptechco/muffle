/**
 * Muffle popup UI controller.
 * First-run preset picker, per-site mode, comfort presets, a live tally of
 * what Muffle calmed on this page, the element picker, and fine-tuning.
 */
(() => {
  const chromeApi = /** @type {any} */ (globalThis).chrome;
  const defaults = /** @type {any} */ (globalThis).MuffleDefaults;
  const storage = /** @type {any} */ (globalThis).MuffleStorage;

  /** Preset id → icon symbol id. */
  const PRESET_ICONS = Object.freeze({
    calm: "#i-calm",
    light: "#i-light",
    motion: "#i-motion",
    focus: "#i-focus"
  });

  /** Fine-tune switches backed by plain boolean profile keys. */
  const BOOLEAN_CONTROLS = Object.freeze([
    "freezeMotion",
    "silenceAudio",
    "quietImages",
    "calmTypography",
    "easyReading",
    "clearClutter",
    "quietAds"
  ]);

  const FINETUNE_KEY = "muffle.popup.finetuneOpen";

  /** @type {number | null} */
  let activeTabId = null;
  let activeHostname = "";
  let isSupportedTab = false;
  /** @type {"global" | "custom" | "off"} */
  let siteMode = "global";
  /** @type {ReturnType<typeof setInterval> | null} */
  let tallyTimer = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let feedbackTimer = null;

  /**
   * Query an element by ID with type narrowing.
   * @template {HTMLElement} T
   * @param {string} id
   * @returns {T}
   */
  function byId(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing popup element #${id}`);
    return /** @type {T} */ (el);
  }

  /**
   * Show a brief inline status message.
   * @param {string} msg
   */
  function setFeedback(msg) {
    byId("feedback").textContent = msg;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      byId("feedback").textContent = "";
    }, 3200);
  }

  /**
   * Paint a range input's filled track to match its value.
   * @param {HTMLInputElement} input
   */
  function paintRange(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    const pct = ((Number(input.value) - min) / (max - min)) * 100;
    input.style.setProperty("--fill", `${Math.max(0, Math.min(100, pct))}%`);
  }

  /**
   * Extract hostname if the tab URL is http/https/file.
   * @param {string | undefined} url
   * @returns {{ supported: boolean, hostname: string }}
   */
  function parseTabUrl(url) {
    if (!url) return { supported: false, hostname: "" };
    try {
      const parsed = new URL(url);
      const supported =
        parsed.protocol === "http:" ||
        parsed.protocol === "https:" ||
        parsed.protocol === "file:";
      return { supported, hostname: parsed.hostname || "" };
    } catch {
      return { supported: false, hostname: "" };
    }
  }

  /**
   * Ask the background worker to refresh the active tab badge.
   */
  function notifyBadgeUpdate() {
    if (!chromeApi?.runtime?.sendMessage) return;
    chromeApi.runtime
      .sendMessage({ type: "MUFFLE_UPDATE_BADGE", tabId: activeTabId })
      .catch(() => {});
  }

  /**
   * Send a message to the page's top frame.
   * @param {Record<string, unknown>} message
   * @returns {Promise<any>}
   */
  async function sendToPage(message) {
    if (activeTabId === null || !chromeApi?.tabs?.sendMessage) return null;
    try {
      return await chromeApi.tabs.sendMessage(activeTabId, message, { frameId: 0 });
    } catch {
      return null;
    }
  }

  /** Counts reported by the page's inner frames (ads, players, embeds). */
  /** @type {Map<number, { counts: Record<string, number>, at: number }>} */
  const frameCounts = new Map();
  /** A frame's report stays in the tally this long without a refresh. */
  const FRAME_REPORT_TTL_MS = 5000;

  if (chromeApi?.runtime?.onMessage) {
    chromeApi.runtime.onMessage.addListener(
      /** @param {any} message @param {any} sender */
      (message, sender) => {
        if (message?.type !== "MUFFLE_FRAME_COUNTS" || !message.counts) return;
        if (sender?.tab?.id !== activeTabId || !sender.frameId) return;
        frameCounts.set(sender.frameId, { counts: message.counts, at: Date.now() });
      }
    );
  }

  /** Ask every frame of the page (not only the top) to report what it calmed. */
  function requestFrameCounts() {
    if (activeTabId === null || !chromeApi?.tabs?.sendMessage) return;
    try {
      const sent = chromeApi.tabs.sendMessage(activeTabId, { type: "MUFFLE_REPORT_COUNTS" });
      sent?.catch?.(() => {});
    } catch {
      // No frame is listening.
    }
  }

  /**
   * Top-frame counts plus every inner frame's recent report.
   * @param {Record<string, number>} top
   * @returns {Record<string, number>}
   */
  function sumFrameCounts(top) {
    /** @type {Record<string, number>} */
    const sum = { ...top };
    const now = Date.now();
    for (const [frameId, entry] of frameCounts) {
      if (now - entry.at > FRAME_REPORT_TTL_MS) {
        frameCounts.delete(frameId);
        continue;
      }
      for (const [key, n] of Object.entries(entry.counts)) {
        sum[key] = (sum[key] || 0) + (Number(n) || 0);
      }
    }
    return sum;
  }

  // ---------- Presets ----------

  /**
   * Build one preset button from the template.
   * @param {{ id: string, title: string, sub: string }} info
   * @returns {HTMLButtonElement}
   */
  function buildPreset(info) {
    const tpl = /** @type {HTMLTemplateElement} */ (byId("tpl-preset"));
    const node = /** @type {HTMLButtonElement} */ (
      /** @type {DocumentFragment} */ (tpl.content.cloneNode(true)).firstElementChild
    );
    node.dataset.preset = info.id;
    node.querySelector("use")?.setAttribute("href", /** @type {any} */ (PRESET_ICONS)[info.id]);
    /** @type {HTMLElement} */ (node.querySelector(".preset-title")).textContent = info.title;
    /** @type {HTMLElement} */ (node.querySelector(".preset-sub")).textContent = info.sub;
    return node;
  }

  /**
   * Render presets into the welcome list and the comfort grid once.
   */
  function buildPresets() {
    const grid = byId("preset-grid");
    const list = byId("welcome-list");
    for (const info of defaults.PRESET_INFO) {
      const tile = buildPreset(info);
      tile.addEventListener("click", () => applyPreset(info.id, info.title));
      grid.appendChild(tile);

      const item = buildPreset(info);
      item.classList.add("preset-wide");
      item.setAttribute("role", "listitem");
      item.removeAttribute("aria-checked");
      item.addEventListener("click", () => finishWelcome(info.id));
      list.appendChild(item);
    }

    // Arrow keys move between presets, like a native radio group.
    grid.addEventListener("keydown", (e) => {
      const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
      if (!keys.includes(e.key)) return;
      const tiles = /** @type {HTMLButtonElement[]} */ ([...grid.querySelectorAll(".preset")]);
      const index = tiles.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
      if (index < 0) return;
      e.preventDefault();
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
      tiles[(index + step + tiles.length) % tiles.length].focus();
    });
  }

  /**
   * Apply a preset to whatever is being edited (global or this site).
   * @param {string} id
   * @param {string} title
   * @returns {Promise<void>}
   */
  async function applyPreset(id, title) {
    const patch = defaults.presetPatch(id);
    if (!patch) return;
    await savePatch(patch);
    setFeedback(`${title} is on${siteMode === "custom" ? ` for ${activeHostname}` : ""}.`);
  }

  // ---------- Welcome ----------

  /**
   * Show either the first-run picker or the main view.
   * @param {boolean} welcome
   */
  function showView(welcome) {
    byId("welcome").hidden = !welcome;
    byId("main-view").hidden = welcome;
  }

  /**
   * Complete first-run setup with a preset (or none, when skipped).
   * @param {string | null} presetId
   * @returns {Promise<void>}
   */
  async function finishWelcome(presetId) {
    if (presetId) {
      const patch = defaults.presetPatch(presetId);
      await storage.setGlobalProfile({ ...patch, enabled: true });
    }
    await storage.setOnboarded();
    notifyBadgeUpdate();
    await render();
    document.body.classList.add("is-arriving");
    showView(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => document.body.classList.remove("is-arriving"));
    });
    const info = defaults.PRESET_INFO.find((/** @type {any} */ p) => p.id === presetId);
    if (info) setFeedback(`${info.title} is on. Change it any time below.`);
    startTally();
  }

  // ---------- Tally ----------

  /**
   * Describe what Muffle calmed on the page.
   * @returns {Promise<void>}
   */
  async function refreshTally() {
    const title = byId("tally-title");
    const sub = byId("tally-sub");
    const row = byId("tally");

    if (!isSupportedTab) {
      row.hidden = false;
      title.textContent = "Muffle can't reach this page";
      sub.textContent = "Browser pages and stores are off limits to extensions.";
      return;
    }
    const status = await sendToPage({ type: "MUFFLE_GET_STATUS" });
    if (!status) {
      title.textContent = "Reload the page to calm it";
      sub.textContent = "It was open before Muffle started.";
      return;
    }
    if (!status.profile?.enabled) {
      title.textContent = "Muffle is resting on this page";
      sub.textContent = "";
      return;
    }
    const c = sumFrameCounts(status.counts || {});
    /** @type {[number, string, string][]} */
    const parts = [
      [c.motion, "moving", "moving"],
      [c.sound, "sound", "sounds"],
      [c.clutter, "pop-up or bar", "pop-ups and bars"],
      [c.ads, "ad", "ads"],
      [c.images, "image", "images"],
      [c.headings, "shouty heading", "shouty headings"],
      [c.hidden, "hidden by you", "hidden by you"]
    ];
    const total = parts.reduce((sum, [n]) => sum + (Number(n) || 0), 0);
    const items = parts
      .filter(([n]) => n > 0)
      .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
    // Softened colours calm every page without being a countable "thing";
    // say so rather than calling the page quiet.
    const softened = Boolean(status.profile.softenVisuals?.enabled);
    if (softened) items.push("colours softened");

    if (total > 0) {
      title.textContent = `${total} ${total === 1 ? "thing" : "things"} calmed on this page`;
      sub.textContent = items.join(" · ");
    } else if (softened) {
      title.textContent = "Colours softened on this page";
      sub.textContent = "Nothing moving, playing or popping up yet. Muffle is watching.";
    } else {
      title.textContent = "Nothing moving or playing yet";
      sub.textContent = "Muffle is watching for anything that starts up.";
    }
  }

  function tick() {
    requestFrameCounts();
    refreshTally();
  }

  function startTally() {
    tick();
    // Inner frames answer a moment later; fold them in without waiting a cycle.
    setTimeout(refreshTally, 400);
    if (tallyTimer) clearInterval(tallyTimer);
    tallyTimer = setInterval(tick, 2000);
  }

  // ---------- Render ----------

  /**
   * Render UI state from current storage.
   * @returns {Promise<void>}
   */
  async function render() {
    const state = await storage.getState();
    const override = activeHostname ? state.sites[activeHostname] ?? null : null;

    if (!activeHostname) {
      siteMode = "global";
    } else if (override === "off") {
      siteMode = "off";
    } else if (override && typeof override === "object") {
      siteMode = "custom";
    } else {
      siteMode = "global";
    }

    const editable =
      siteMode === "custom" ? defaults.normalizeProfile(override, state.global) : state.global;

    // Header master switch: always the global on/off, whatever the site mode.
    const masterOn = Boolean(state.global.enabled);
    /** @type {HTMLInputElement} */ (byId("ctrl-enabled")).checked = masterOn;

    // Site card
    byId("site-hostname").textContent =
      activeHostname || (isSupportedTab ? "local file" : "restricted page");
    document.querySelectorAll("#site-mode-group .seg-btn").forEach((btn) => {
      const button = /** @type {HTMLButtonElement} */ (btn);
      const active = button.dataset.mode === siteMode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
      button.disabled = !activeHostname;
    });
    const segGroup = byId("site-mode-group");
    segGroup.style.setProperty("--i", String({ global: 0, custom: 1, off: 2 }[siteMode]));
    segGroup.classList.toggle("is-empty", !activeHostname);

    // Hide-something row
    const hidden = activeHostname ? await storage.getHiddenSelectors(activeHostname) : [];
    /** @type {HTMLButtonElement} */ (byId("btn-pick")).disabled = !isSupportedTab || !activeHostname;
    byId("hidden-sub").textContent =
      hidden.length > 0
        ? `${hidden.length} ${hidden.length === 1 ? "part" : "parts"} hidden on this site`
        : "Point and click. Remembered here.";
    byId("btn-restore").hidden = hidden.length === 0;

    // Scope + muted state
    const resting = !masterOn || siteMode === "off";
    document.body.classList.toggle("is-resting", resting);
    const hint = byId("scope-hint");
    if (!masterOn) {
      hint.textContent = "Muffle is off everywhere";
    } else if (siteMode === "off") {
      hint.textContent = `Off on ${activeHostname}`;
    } else if (siteMode === "custom") {
      hint.textContent = `Just ${activeHostname}`;
    } else {
      hint.textContent = "Everywhere";
    }

    // Presets
    const matched = defaults.matchPreset(editable);
    document.querySelectorAll("#preset-grid .preset").forEach((node) => {
      const tile = /** @type {HTMLButtonElement} */ (node);
      const on = tile.dataset.preset === matched;
      tile.classList.toggle("is-active", on);
      tile.setAttribute("aria-checked", String(on));
      // Roving tabindex: one tab stop for the group.
      tile.tabIndex = on || (!matched && tile.dataset.preset === "calm") ? 0 : -1;
    });
    byId("tuned-note").hidden = Boolean(matched);

    // Fine-tune controls
    for (const key of BOOLEAN_CONTROLS) {
      /** @type {HTMLInputElement} */ (byId(`ctrl-${key}`)).checked = Boolean(editable[key]);
    }
    /** @type {HTMLInputElement} */ (byId("ctrl-visuals")).checked = Boolean(editable.softenVisuals.enabled);
    for (const key of ["saturation", "brightness", "warmth"]) {
      const input = /** @type {HTMLInputElement} */ (byId(`ctrl-${key}`));
      input.value = String(editable.softenVisuals[key]);
      byId(`val-${key}`).textContent = `${editable.softenVisuals[key]}%`;
      paintRange(input);
    }
    byId("visual-sliders").classList.toggle("is-disabled", !editable.softenVisuals.enabled);
  }

  /**
   * Persist a patch to either the active site's custom override or global defaults.
   * @param {Record<string, unknown>} patch
   * @returns {Promise<void>}
   */
  async function savePatch(patch) {
    if (siteMode === "custom" && activeHostname) {
      await storage.setSiteOverride(activeHostname, patch);
    } else {
      await storage.setGlobalProfile(patch);
    }
    notifyBadgeUpdate();
    await render();
    setTimeout(refreshTally, 300);
  }

  // ---------- Fine-tune disclosure ----------

  /**
   * Open or close the fine-tune section.
   * @param {boolean} open
   */
  function setFinetune(open) {
    byId("btn-finetune").setAttribute("aria-expanded", String(open));
    byId("finetune").classList.toggle("is-open", open);
    byId("finetune").inert = !open;
    try {
      localStorage.setItem(FINETUNE_KEY, open ? "1" : "0");
    } catch {
      // Ignore storage errors.
    }
  }

  // ---------- Shortcuts ----------

  /**
   * Show the keyboard shortcuts the user has, if any.
   * @returns {Promise<void>}
   */
  async function renderShortcuts() {
    if (!chromeApi?.commands?.getAll) return;
    try {
      const commands = await chromeApi.commands.getAll();
      /** @param {string} name */
      const keyFor = (name) => commands.find((/** @type {any} */ c) => c.name === name)?.shortcut || "";
      const toggleKey = keyFor("toggle-site");
      const pickKey = keyFor("hide-element");
      if (toggleKey) {
        const hint = byId("shortcut-hint");
        hint.textContent = "";
        const kbd = document.createElement("kbd");
        kbd.className = "kbd";
        kbd.textContent = toggleKey;
        hint.append(kbd, " turns Muffle on or off for a site");
        hint.hidden = false;
      }
      if (pickKey) {
        const kbd = byId("kbd-pick");
        kbd.textContent = pickKey;
        kbd.hidden = false;
      }
    } catch {
      // Commands API unavailable.
    }
  }

  // ---------- Events ----------

  /**
   * Wire up all popup event listeners.
   */
  function bindEvents() {
    // Site mode segmented buttons
    document.querySelectorAll("#site-mode-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!activeHostname) return;
        const mode = /** @type {HTMLButtonElement} */ (btn).dataset.mode;
        if (mode === "global") {
          await storage.removeSiteOverride(activeHostname);
        } else if (mode === "off") {
          await storage.setSiteOverride(activeHostname, "off");
        } else if (mode === "custom") {
          const globalProfile = await storage.getGlobalProfile();
          await storage.setSiteOverride(activeHostname, globalProfile);
        }
        notifyBadgeUpdate();
        await render();
        setTimeout(refreshTally, 300);
      });
    });

    byId("ctrl-enabled").addEventListener("change", async (e) => {
      await storage.setGlobalProfile({ enabled: /** @type {HTMLInputElement} */ (e.target).checked });
      notifyBadgeUpdate();
      await render();
      setTimeout(refreshTally, 300);
    });

    for (const key of BOOLEAN_CONTROLS) {
      byId(`ctrl-${key}`).addEventListener("change", (e) => {
        savePatch({ [key]: /** @type {HTMLInputElement} */ (e.target).checked });
      });
    }
    byId("ctrl-visuals").addEventListener("change", (e) => {
      savePatch({ softenVisuals: { enabled: /** @type {HTMLInputElement} */ (e.target).checked } });
    });

    for (const key of ["saturation", "brightness", "warmth"]) {
      const input = /** @type {HTMLInputElement} */ (byId(`ctrl-${key}`));
      input.addEventListener("input", () => {
        byId(`val-${key}`).textContent = `${input.value}%`;
        paintRange(input);
      });
      input.addEventListener("change", () => {
        savePatch({ softenVisuals: { [key]: Number(input.value) } });
      });
    }

    // Element picker: hand off to the page and get out of the way.
    byId("btn-pick").addEventListener("click", async () => {
      const ok = await sendToPage({ type: "MUFFLE_START_PICKER" });
      if (ok) {
        window.close();
      } else {
        setFeedback("Reload the page, then try again.");
      }
    });
    byId("btn-restore").addEventListener("click", async () => {
      if (!activeHostname) return;
      await storage.setHiddenSelectors(activeHostname, []);
      await render();
      setFeedback("Everything you hid is back.");
    });

    byId("btn-finetune").addEventListener("click", () => {
      setFinetune(byId("btn-finetune").getAttribute("aria-expanded") !== "true");
    });

    byId("btn-skip-welcome").addEventListener("click", () => finishWelcome(null));

    // Reset defaults (two-step: first tap arms, second confirms)
    const resetBtn = byId("btn-reset");
    const resetLabel = byId("btn-reset-label");
    /** @type {ReturnType<typeof setTimeout> | null} */
    let resetTimer = null;
    const disarmReset = () => {
      resetBtn.classList.remove("is-armed");
      resetLabel.textContent = "Reset to defaults";
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = null;
    };
    resetBtn.addEventListener("click", async () => {
      if (!resetBtn.classList.contains("is-armed")) {
        resetBtn.classList.add("is-armed");
        resetLabel.textContent = "Click again to reset";
        resetTimer = setTimeout(disarmReset, 3000);
        return;
      }
      disarmReset();
      await storage.resetGlobalProfile();
      if (activeHostname) {
        await storage.removeSiteOverride(activeHostname);
      }
      notifyBadgeUpdate();
      await render();
      setFeedback("Reset to defaults.");
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    try {
      if (chromeApi?.tabs?.query) {
        const tabs = await chromeApi.tabs.query({ active: true, currentWindow: true });
        const tab = tabs?.[0];
        if (tab && typeof tab.id === "number") {
          activeTabId = tab.id;
          const parsed = parseTabUrl(tab.url);
          isSupportedTab = parsed.supported;
          activeHostname = parsed.hostname;
        }
      }
    } catch {
      // Fallback gracefully if active tab cannot be queried.
    }

    buildPresets();
    bindEvents();
    let finetuneOpen = false;
    try {
      finetuneOpen = localStorage.getItem(FINETUNE_KEY) === "1";
    } catch {
      // Ignore.
    }
    setFinetune(finetuneOpen);
    await render();
    renderShortcuts();

    const onboarded = await storage.isOnboarded();
    showView(!onboarded);
    if (onboarded) startTally();

    // Enable transitions only after the first paint, so nothing slides in on open.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => document.body.classList.add("is-ready"));
    });
  });
})();
