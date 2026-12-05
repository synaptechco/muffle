# Privacy Policy for Muffle

**Effective Date:** December 4, 2026  
**Publisher:** Synaptech LLC (`https://synaptechco.com`)  
**Contact:** `support@synaptechco.com`

## Summary

Muffle is a 100% local, privacy-first browser extension. **We do not collect, store, transmit, sell, or share any personal data, browsing history, or telemetry.**

## Data Handling

- **Zero network requests:** Muffle's extension pages enforce `connect-src 'none'` in `content_security_policy`, and the extension makes no external network calls.
- **Local storage only:** Your sensory-calming presets, feature toggles, and per-site overrides are stored locally on your device using `chrome.storage.local` (and never leave your browser).
- **No analytics or tracking:** Muffle contains no ads, no analytics SDKs, no crash reporting, and no user accounts.

## Permissions Used

- **`storage`:** Saves your preferences and per-site profiles locally on your device.
- **`activeTab`:** Allows the popup to read and update the calming state for the tab you are currently viewing.
- **Host access (`<all_urls>`):** Used solely by local content scripts at `document_start` to apply CSS and DOM calming rules before pages paint. Page content is processed strictly in-memory on your device and is never read for tracking or sent anywhere.

## Contact

If you have questions about this Privacy Policy, contact us at **`support@synaptechco.com`** or open an issue on [GitHub](https://github.com/synaptechco/muffle/issues).
