# Muffle

**Muffle. Sensory-friendly browsing by Synaptech.**

A lightweight, zero-bloat Chrome extension (Manifest V3) that acts like noise-canceling headphones for the browser—calming flashing, auto-playing, visually loud, and cluttered websites in real time for people with sensory sensitivities, ADHD, autism, migraines, or digital fatigue.

## Core Principles

- **100% Local & Private:** Zero accounts, zero ads, zero telemetry, zero AI dependencies, and zero network permissions (`connect-src 'none'`).
- **Fast & Reversible:** Every rule is non-destructive. One click or keyboard shortcut (`Alt+Shift+H`) cleanly restores the page.
- **Minimal UX:** A calm, tiny popup that respects your attention.

## v1 Capabilities

1. **Freeze Motion:** Force `prefers-reduced-motion: reduce`, pause CSS animations/transitions, freeze animated GIFs/WebPs on a static frame, and block `<video autoplay>`.
2. **Soften Contrast & Saturation:** Adjustable saturation reduction and a gentle warm/dimming filter without breaking page layouts.
3. **Calm Loud Typography:** Optional toggle to normalize ALL-CAPS headings into sentence case and suppress blinking/pulsing badges.
4. **Clear Sticky Clutter:** Suppress fixed/sticky floating bars, chat bubbles, and overlay nags.
5. **Instant "Hush" Panic Shortcut (`Alt+Shift+H`):** One keystroke to engage maximum calm on the current tab.
6. **Per-Site Profiles & Portability:** Per-domain overrides in `chrome.storage.local` with simple JSON import/export.

## Permissions & Privacy Verification

Muffle requests only two permissions in [`manifest.json`](manifest.json):

- `storage` — saves your preferences and per-site overrides locally in `chrome.storage.local`.
- `activeTab` — lets the popup and `Alt+Shift+H` shortcut interact with the currently active tab.

Extension pages are locked down with `connect-src 'none'` in `content_security_policy` so no network requests can ever be made. Content scripts match `<all_urls>` at `document_start` solely to apply local CSS/DOM calming before pages paint; users who prefer manual-only activation can set **Site access → On click** in Chrome's extension details.

## Local Development (Zero Build Step)

1. Clone this repository.
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the `muffle` repository root.
4. (Optional) Run `node --test` for unit tests and `npx --yes -p typescript@5 tsc --noEmit` to type-check the JSDoc annotations.

## License

[MIT](LICENSE) © Synaptech
