# Contributing to Muffle

Thank you for helping make the web calmer and more accessible!

## Ground Rules

1. **Zero network egress:** Never add `fetch`, `XMLHttpRequest`, `WebSocket`, `navigator.sendBeacon`, external fonts, external scripts, or telemetry.
2. **Zero runtime dependencies:** Keep the extension loadable directly via `chrome://extensions` → **Load unpacked** with no build step required.
3. **Reversibility first:** Every DOM or style change must be cleanly reversible when toggled off without reloading the page.
4. **Type safety via JSDoc:** Annotate new functions and data structures with JSDoc so `tsc --noEmit` stays green.

## Getting Started

1. Fork and clone the repository.
2. Load the root folder in `chrome://extensions` (**Developer mode** → **Load unpacked**).
3. Make your changes and test on real sites (news sites, SPAs, and web apps).
4. Run checks before opening a PR:
   ```bash
   npx tsc --noEmit
   ```

## Reporting Broken Sites

If Muffle breaks a site's layout, please open an issue with:
- The site URL (or type of page)
- Which Muffle feature(s) were active
- Whether toggling Muffle off restored the layout cleanly
