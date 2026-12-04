/**
 * Muffle popup UI controller.
 * Manages per-tab Instant Hush, per-site overrides, global defaults,
 * and local JSON import/export.
 */
(() => {
  const chromeApi = /** @type {any} */ (globalThis).chrome;
  const defaults = /** @type {any} */ (globalThis).MuffleDefaults;
  const storage = /** @type {any} */ (globalThis).MuffleStorage;

  /** @type {number | null} */
  let activeTabId = null;
  let activeHostname = "";
  let isSupportedTab = false;
  let tabHush = false;
  /** @type {"global" | "custom" | "off"} */
  let siteMode = "global";

  /**
   * Query an element by ID with type narrowing.
   * @param {string} id
   * @returns {HTMLElement}
   */
  function byId(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing popup element #${id}`);
    return el;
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

  /** @type {ReturnType<typeof setTimeout> | null} */
  let feedbackTimer = null;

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
   * Render UI state from current storage + tab Hush state.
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

    const effective = defaults.resolveProfile(state.global, override, tabHush);
    const editable =
      siteMode === "custom"
        ? defaults.normalizeProfile(override, state.global)
        : state.global;

    // Header pill & Hush button
    const pill = byId("status-pill");
    pill.classList.remove("pill-on", "pill-hush");
    if (effective.hushMax) {
      pill.textContent = "Hush";
      pill.classList.add("pill-hush");
    } else if (effective.enabled) {
      pill.textContent = "On";
      pill.classList.add("pill-on");
    } else {
      pill.textContent = "Off";
    }

    const hushBtn = /** @type {HTMLButtonElement} */ (byId("hush-btn"));
    hushBtn.setAttribute("aria-pressed", String(tabHush));
    hushBtn.disabled = !isSupportedTab;
    byId("hush-btn").querySelector(".hush-sub").textContent = tabHush
      ? "On — tap to restore"
      : "Maximum calm on this tab";

    // Site card
    byId("site-hostname").textContent = activeHostname || (isSupportedTab ? "local file" : "restricted page");
    document.querySelectorAll("#site-mode-group .seg-btn").forEach((btn) => {
      const button = /** @type {HTMLButtonElement} */ (btn);
      const mode = button.dataset.mode;
      button.classList.toggle("is-active", mode === siteMode);
      button.disabled = !activeHostname;
    });
    const segGroup = byId("site-mode-group");
    const modeIndex = { global: 0, custom: 1, off: 2 }[siteMode];
    segGroup.style.setProperty("--i", String(modeIndex));
    segGroup.classList.toggle("is-empty", !activeHostname);

    // Scope hint & disabled state when site is "off" (unless Hush is active)
    const controlsCard = byId("controls-card");
    const isBypassed = siteMode === "off" && !tabHush;
    controlsCard.classList.toggle("is-muted", isBypassed || tabHush);

    const hint = byId("scope-hint");
    if (tabHush) {
      hint.textContent = "Instant Hush active on this tab (Alt+Shift+H)";
    } else if (siteMode === "off") {
      hint.textContent = `Bypassed on ${activeHostname}`;
    } else if (siteMode === "custom") {
      hint.textContent = `Custom rules for ${activeHostname}`;
    } else {
      hint.textContent = "Editing global defaults";
    }

    // Populate controls from editable profile
    const ctrlEnabled = /** @type {HTMLInputElement} */ (byId("ctrl-enabled"));
    const ctrlMotion = /** @type {HTMLInputElement} */ (byId("ctrl-motion"));
    const ctrlVisuals = /** @type {HTMLInputElement} */ (byId("ctrl-visuals"));
    const ctrlSaturation = /** @type {HTMLInputElement} */ (byId("ctrl-saturation"));
    const ctrlBrightness = /** @type {HTMLInputElement} */ (byId("ctrl-brightness"));
    const ctrlWarmth = /** @type {HTMLInputElement} */ (byId("ctrl-warmth"));
    const ctrlTypography = /** @type {HTMLInputElement} */ (byId("ctrl-typography"));
    const ctrlClutter = /** @type {HTMLInputElement} */ (byId("ctrl-clutter"));

    ctrlEnabled.checked = Boolean(editable.enabled);
    ctrlMotion.checked = Boolean(editable.freezeMotion);
    ctrlVisuals.checked = Boolean(editable.softenVisuals.enabled);
    ctrlSaturation.value = String(editable.softenVisuals.saturation);
    ctrlBrightness.value = String(editable.softenVisuals.brightness);
    ctrlWarmth.value = String(editable.softenVisuals.warmth);
    ctrlTypography.checked = Boolean(editable.calmTypography);
    ctrlClutter.checked = Boolean(editable.clearClutter);

    byId("val-saturation").textContent = `${editable.softenVisuals.saturation}%`;
    byId("val-brightness").textContent = `${editable.softenVisuals.brightness}%`;
    byId("val-warmth").textContent = `${editable.softenVisuals.warmth}%`;

    paintRange(ctrlSaturation);
    paintRange(ctrlBrightness);
    paintRange(ctrlWarmth);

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
  }

  /**
   * Wire up all popup event listeners.
   */
  function bindEvents() {
    // Instant Hush toggle
    byId("hush-btn").addEventListener("click", async () => {
      if (activeTabId === null || !isSupportedTab) return;
      tabHush = !tabHush;
      await storage.setTabHush(activeTabId, tabHush);
      if (chromeApi?.tabs?.sendMessage) {
        chromeApi.tabs
          .sendMessage(activeTabId, { type: "MUFFLE_SET_TAB_HUSH", hushMax: tabHush })
          .catch(() => {});
      }
      notifyBadgeUpdate();
      await render();
    });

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
      });
    });

    // Toggles
    byId("ctrl-enabled").addEventListener("change", (e) => {
      savePatch({ enabled: /** @type {HTMLInputElement} */ (e.target).checked });
    });
    byId("ctrl-motion").addEventListener("change", (e) => {
      savePatch({ freezeMotion: /** @type {HTMLInputElement} */ (e.target).checked });
    });
    byId("ctrl-visuals").addEventListener("change", (e) => {
      savePatch({
        softenVisuals: { enabled: /** @type {HTMLInputElement} */ (e.target).checked }
      });
    });
    byId("ctrl-typography").addEventListener("change", (e) => {
      savePatch({ calmTypography: /** @type {HTMLInputElement} */ (e.target).checked });
    });
    byId("ctrl-clutter").addEventListener("change", (e) => {
      savePatch({ clearClutter: /** @type {HTMLInputElement} */ (e.target).checked });
    });

    // Sliders (live output update on input, persist on change/input)
    /**
     * Bind a range slider to a softenVisuals property.
     * @param {string} inputId
     * @param {string} outputId
     * @param {"saturation" | "brightness" | "warmth"} key
     */
    function bindSlider(inputId, outputId, key) {
      const input = /** @type {HTMLInputElement} */ (byId(inputId));
      input.addEventListener("input", () => {
        byId(outputId).textContent = `${input.value}%`;
        paintRange(input);
      });
      input.addEventListener("change", () => {
        savePatch({ softenVisuals: { [key]: Number(input.value) } });
      });
    }

    bindSlider("ctrl-saturation", "val-saturation", "saturation");
    bindSlider("ctrl-brightness", "val-brightness", "brightness");
    bindSlider("ctrl-warmth", "val-warmth", "warmth");

    // Export JSON
    byId("btn-export").addEventListener("click", async () => {
      const json = await storage.exportJSON();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "muffle-settings.json";
      a.click();
      URL.revokeObjectURL(url);
      setFeedback("Exported muffle-settings.json");
    });

    // Import JSON
    const fileInput = /** @type {HTMLInputElement} */ (byId("import-file"));
    byId("btn-import").addEventListener("click", () => {
      fileInput.value = "";
      fileInput.click();
    });

    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const result = await storage.importJSON(text);
        if (result.ok) {
          notifyBadgeUpdate();
          await render();
          setFeedback("Imported settings.");
        } else {
          setFeedback(result.error || "Invalid settings file.");
        }
      } catch {
        setFeedback("Could not read file.");
      }
    });

    // Reset defaults (two-step: first tap arms, second confirms)
    const resetBtn = byId("btn-reset");
    /** @type {ReturnType<typeof setTimeout> | null} */
    let resetTimer = null;
    const disarmReset = () => {
      resetBtn.classList.remove("is-armed");
      resetBtn.textContent = "Reset";
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = null;
    };
    resetBtn.addEventListener("click", async () => {
      if (!resetBtn.classList.contains("is-armed")) {
        resetBtn.classList.add("is-armed");
        resetBtn.textContent = "Tap again to reset";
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
          tabHush = await storage.getTabHush(tab.id);
        }
      }
    } catch {
      // Fallback gracefully if active tab cannot be queried.
    }

    bindEvents();
    await render();
    // Enable transitions only after the first paint, so nothing slides in on open.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => document.body.classList.add("is-ready"));
    });
  });
})();
