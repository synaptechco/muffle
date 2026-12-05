#!/usr/bin/env node
/**
 * Build the store uploads: dist/muffle-<version>-chrome.zip and
 * dist/muffle-<version>-firefox.zip with only what the extension needs
 * (manifest, src/, icon PNGs, licence). Tests, branding sources and editor
 * folders stay out. No dependencies; needs Node 22.2+.
 *
 * manifest.json serves both browsers: Chrome runs background.service_worker,
 * Firefox runs background.scripts. Chrome warns about the Firefox-only keys
 * ("'background.scripts' requires manifest version of 2 or lower"), so the
 * Chrome zip gets a manifest with them removed.
 *
 * Usage: node scripts/package.js
 */
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const root = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

/** @param {string} dir @returns {string[]} repo-relative paths, forward slashes */
function walk(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    return e.isDirectory() ? walk(rel) : [rel];
  });
}

const files = [
  "manifest.json",
  "LICENSE",
  ...walk("src"),
  ...walk("icons").filter((f) => f.endsWith(".png"))
].sort();

// Every file the manifest points at must be in the package.
const referenced = [
  manifest.background?.service_worker,
  ...(manifest.background?.scripts || []),
  manifest.action?.default_popup,
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  ...(manifest.content_scripts || []).flatMap((c) => [...(c.js || []), ...(c.css || [])])
].filter(Boolean);
const missing = [...new Set(referenced)].filter((f) => !files.includes(f));
if (missing.length) {
  console.error(`manifest.json points at files that aren't packaged:\n  ${missing.join("\n  ")}`);
  process.exit(1);
}

// Minimal zip writer (deflate, fixed timestamp so builds are reproducible).
const DOS_TIME = 0;
const DOS_DATE = (1 << 5) | 1; // 1980-01-01

/** @param {string} target @param {Record<string, Buffer>} overrides */
function writeZip(target, overrides) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of files) {
    const data = overrides[name] || fs.readFileSync(path.join(root, name));
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const crc = zlib.crc32(data);
    const nameBuf = Buffer.from(name, "utf8");

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + packed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);

  const out = path.join(root, "dist", `muffle-${manifest.version}-${target}.zip`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.concat([...locals, ...centrals, end]));
  console.log(`${path.relative(root, out)}: ${files.length} files, ${(fs.statSync(out).size / 1024).toFixed(1)} KB`);
}

// Chrome: drop the Firefox-only keys it warns about.
const chromeManifest = structuredClone(manifest);
delete chromeManifest.background.scripts;
delete chromeManifest.browser_specific_settings;
writeZip("chrome", { "manifest.json": Buffer.from(JSON.stringify(chromeManifest, null, 2) + "\n") });

// Firefox: the manifest as written (it reads background.scripts).
writeZip("firefox", {});
