/**
 * Muffle Typography module:
 * - Normalizes literal ALL-CAPS headings (h1-h6) to calm sentence case
 *   using a WeakMap-backed TreeWalker.
 * - Cleanly restores exact original text on disable without page reload.
 */
(() => {
  let active = false;

  /** @type {WeakMap<Text, string>} */
  const originalTextMap = new WeakMap();
  /** @type {Set<Text>} */
  const modifiedNodes = new Set();

  const ACRONYMS = new Set([
    "AI",
    "API",
    "CSS",
    "EU",
    "FAQ",
    "HTML",
    "HTTP",
    "HTTPS",
    "ID",
    "JSON",
    "PDF",
    "UI",
    "UK",
    "URL",
    "US",
    "USA",
    "USB",
    "UX"
  ]);

  /**
   * Determine whether a string is predominantly ALL-CAPS.
   * @param {string} text
   * @returns {boolean}
   */
  function isAllCapsText(text) {
    const letters = text.match(/[A-Za-z]/g);
    if (!letters || letters.length < 4) return false;
    let upperCount = 0;
    for (const ch of letters) {
      if (ch >= "A" && ch <= "Z") upperCount++;
    }
    return upperCount / letters.length >= 0.9;
  }

  /**
   * Convert an ALL-CAPS string to calm sentence case while preserving whitespace
   * and common short acronyms.
   * @param {string} text
   * @returns {string}
   */
  function toSentenceCase(text) {
    const lower = text.toLowerCase();
    let result = lower.replace(
      /(^\s*|[.!?]\s+)([a-z])/g,
      (_m, prefix, char) => prefix + char.toUpperCase()
    );

    result = result.replace(/\b([a-z]{2,5})\b/g, (word) => {
      const upper = word.toUpperCase();
      return ACRONYMS.has(upper) ? upper : word;
    });

    return result;
  }

  /**
   * Walk text nodes within a heading element and normalize ALL-CAPS text.
   * @param {Element} heading
   */
  function processHeading(heading) {
    if (!active) return;
    // Never rewrite text the user is typing (blog editors, mail compose,
    // designMode frames): the change would be saved with their work.
    if (/** @type {HTMLElement} */ (heading).isContentEditable) return;
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const textNode = /** @type {Text} */ (node);
      const val = textNode.nodeValue || "";
      if (!originalTextMap.has(textNode) && isAllCapsText(val)) {
        originalTextMap.set(textNode, val);
        modifiedNodes.add(textNode);
        textNode.nodeValue = toSentenceCase(val);
      }
      node = walker.nextNode();
    }
  }

  /**
   * Scan a root node for heading elements.
   * @param {ParentNode} root
   */
  function scan(root) {
    if (!active || !root) return;
    if (root instanceof Element && /^H[1-6]$/.test(root.tagName)) {
      processHeading(root);
    }
    if (typeof root.querySelectorAll === "function") {
      root.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((el) => {
        processHeading(el);
      });
    }
  }

  /**
   * Restore modified text nodes to their original strings. A node the page
   * has rewritten since (a live score, say) keeps the page's newer text.
   */
  function revertAll() {
    for (const textNode of modifiedNodes) {
      const orig = originalTextMap.get(textNode);
      if (
        typeof orig === "string" &&
        textNode.isConnected &&
        textNode.nodeValue === toSentenceCase(orig)
      ) {
        textNode.nodeValue = orig;
      }
      originalTextMap.delete(textNode);
    }
    modifiedNodes.clear();
  }

  /**
   * Update module state from the resolved MuffleProfile.
   * @param {any} profile
   */
  function update(profile) {
    const shouldEnable = Boolean(profile?.enabled && profile?.calmTypography);
    if (shouldEnable === active) {
      if (active && document.body) scan(document.body);
      return;
    }
    active = shouldEnable;
    if (active) {
      if (document.body) scan(document.body);
    } else {
      revertAll();
    }
  }

  /** @type {any} */ (globalThis).MuffleTypography = {
    update,
    scan,
    isAllCapsText,
    toSentenceCase,
    isActive: () => active,
    prune: () => /** @type {any} */ (globalThis).MuffleDefaults?.dropDisconnected(modifiedNodes),
    count: () => modifiedNodes.size
  };
})();
