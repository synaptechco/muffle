# Muffle

![Muffle: calm the loud web in one click](branding/store/muffle-tile-marquee.png)

**Muffle. Sensory-friendly browsing by Synaptech.**

A lightweight, zero-bloat Chrome extension (Manifest V3) that acts like noise-canceling headphones for the browser—calming flashing, auto-playing, visually loud, and cluttered websites in real time for people with sensory sensitivities, ADHD, autism, migraines, or digital fatigue.

![The same news page before and after Muffle: autoplay paused, ads quieted, colours softened, pop-ups gone](branding/store/muffle-before-after.png)

## Core Principles

- **100% Local & Private:** Zero accounts, zero ads, zero telemetry, zero AI dependencies, and zero network permissions (`connect-src 'none'`).
- **Fast & Reversible:** Every rule is non-destructive. One click cleanly restores the page.
- **Minimal UX:** A calm, tiny popup that respects your attention.

## Capabilities

**Comfort profiles.** Pick what makes browsing hard and Muffle sets itself up. The first time you open Muffle it asks you to pick one:

| Profile | For | What it turns on |
|---|---|---|
| Muffle everything | Autistic and low-stim browsing | Motion, sound, colour, typography, clutter, ads |
| Light sensitive | Migraine and photophobia | Dimmer, warmer colour, quiet images, plus motion and clutter |
| Motion sensitive | Vestibular disorders, motion sickness | Motion, sound, clutter and ads; colours left alone |
| Focus | ADHD and distraction | Motion, sound, clutter, ads, calm typography, easier reading |

Everything can be fine-tuned, globally or per site.

![The Muffle popup: one switch per site, a live tally of what was calmed, hide-anything picker and comfort profiles](branding/store/muffle-popup.png)

1. **Freeze Motion.** Stops CSS animations and transitions, scroll-driven animations, fixed-background parallax and page transitions. Also stops script-driven animations, SVG animation and marquees, freezes animated GIFs, and pauses video that starts without a click. Muffle also catches motion that scripts drive:
   - **JS parallax and tickers:** elements whose transform keeps changing while you scroll or sit still get pinned where they started. Clicking (e.g. a carousel arrow) still moves them.
   - **Carousels:** common libraries (Swiper, Slick, Splide, Glide, Flickity, Bootstrap, Owl, Keen, Embla) are asked to pause the way their own "pause on hover" works.
   - **Canvas, WebGL, Lottie, GSAP loops:** animation frames run only while you're scrolling, clicking or typing, plus a short grace period. Lottie players are paused outright.
2. **Quiet Surprise Sounds.** Audio that starts without a click is paused and video is muted. This includes `new Audio()` and Web Audio. Anything you started yourself is left alone, so playlists keep going.
3. **Soften Colour and Quiet Images.** Adjustable saturation, brightness and warmth. Large images can be dimmed until you point at them.
4. **Calm Typography and Easier Reading.** Turns ALL-CAPS headings into sentence case and quiets blinking badges. Optionally switches body text to a plain system font with roomier spacing; code and editors are left alone.
5. **Clear Clutter.** Hides sticky bars, chat bubbles, cookie and promo banners, push-notification "soft asks", floating mini video players, and pop-ups that open without a click (page scrolling is unlocked again). Unprompted browser notification-permission prompts are declined quietly.
6. **Quiet Ads.** Ads are faded and greyed in place rather than removed, so layouts never jump. Known ad markup is caught, plus any slot a site names as an ad in its own ids and classes.
7. **Hide Something.** Point at any part of a page and click to hide it on that site from now on. Use ↑/↓ to grow or shrink the selection; Undo is one click. Restore everything from the popup.
8. **Calmed-on-this-page tally.** The popup shows how many things Muffle quieted on the current page, and what kind, counting inside ad slots, players and embeds as well as the page itself. When colours are softened it says so, rather than calling a busy page quiet.
9. **Per-Site Profiles.** Global, Custom or Off per site, stored in `chrome.storage.local`.

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> | Turn Muffle on or off for the current site |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> | Hide something on this page |

Change them at `chrome://extensions/shortcuts` (Chrome, Edge) or in Firefox via **Add-ons → ⚙ → Manage Extension Shortcuts**.

## Permissions & Privacy Verification

Muffle requests only two permissions in [`manifest.json`](manifest.json):

- `storage` — saves your preferences and per-site overrides locally in `chrome.storage.local`.
- `activeTab` — lets the popup interact with the currently active tab.

Extension pages are locked down with `connect-src 'none'` in `content_security_policy` so no network requests can ever be made. Content scripts match `<all_urls>` at `document_start` solely to apply local CSS/DOM calming before pages paint; users who prefer manual-only activation can set **Site access → On click** in Chrome's extension details.

Muffle also runs a small script in the page's own JavaScript world (`src/content/main-world.js`), because animation loops, `new Audio()` and notification prompts can't be reached from an isolated content script. That script has no access to extension APIs and sends nothing anywhere. It only reads Muffle's on/off attributes on `<html>` and reports a tally back with a DOM event.

## Local Development (Zero Build Step)

One `manifest.json` works in Chrome, Edge and Firefox.

**Chrome or Edge (121+)**
1. Clone this repository.
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the `muffle` repository root.

**Firefox (128+)**
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `manifest.json`.
3. In **Add-ons → Muffle → Permissions**, allow access to all websites (Firefox asks for host access separately in Manifest V3).

Firefox uses `background.scripts` and Chrome uses `background.service_worker`; each browser ignores the other key. Chrome may list `browser_specific_settings` as an unrecognised key, which is harmless.

**Checks:** run `node --test` for unit tests and `npx --yes -p typescript@5 tsc --noEmit` to type-check the JSDoc annotations.

**Packaging:** run `node scripts/package.js` (Node 22.2+) to build `dist/muffle-<version>-chrome.zip` (Chrome Web Store; Firefox-only manifest keys removed so Chrome doesn't warn about them) and `dist/muffle-<version>-firefox.zip` (Firefox Add-ons). It contains only the manifest, `src/`, the icon PNGs and the licence, and fails if the manifest points at a missing file.

## License

[MIT](LICENSE) © Synaptech LLC

<a href="https://github.com/synaptechco">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="branding/store/synaptech-lockup-light.png">
    <img src="branding/store/synaptech-lockup-dark.png" alt="Synaptech" width="180">
  </picture>
</a>
