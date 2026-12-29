/**
 * Cross-browser release builder for StratTrader (POSIX `/` zip paths for 100% Firefox & macOS/Linux/Windows compatibility!):
 * 1) StratTrader-vX.Y.Z-chromium.zip — Opera GX, Opera, Chrome, Microsoft Edge, Brave, Vivaldi, Yandex
 * 2) StratTrader-vX.Y.Z-firefox.zip  — Mozilla Firefox, Zen, Waterfox, LibreWolf (flat root + gecko manifest)
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const baseManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const ver = baseManifest.version;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Minimal pure-Node ZIP writer ensuring strict POSIX `/` entry names (required by Firefox WebExtensions loader).
 */
function writePosixZip(outZipPath, entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { posixName, data } of entries) {
    const nameBuf = Buffer.from(posixName.replace(/\\/g, "/"), "utf8");
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    const compBuf = zlib.deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = compBuf.length < rawBuf.length;
    const payload = useDeflate ? compBuf : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBuf);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0x599d, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(payload.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0x0800, 8);
    centralHdr.writeUInt16LE(method, 10);
    centralHdr.writeUInt16LE(0, 12);
    centralHdr.writeUInt16LE(0x599d, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(payload.length, 20);
    centralHdr.writeUInt32LE(rawBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);

    localParts.push(localHdr, nameBuf, payload);
    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outZipPath, Buffer.concat([...localParts, ...centralParts, eocd]));
}

function collectFiles(absPath, relPosix, out) {
  const stat = fs.statSync(absPath);
  if (stat.isDirectory()) {
    for (const item of fs.readdirSync(absPath).sort()) {
      collectFiles(path.join(absPath, item), `${relPosix}/${item}`, out);
    }
  } else {
    out.push({ posixName: relPosix.replace(/^\/+/, ""), data: fs.readFileSync(absPath) });
  }
}

if (fs.existsSync(DIST)) {
  fs.rmSync(DIST, { recursive: true, force: true });
}
fs.mkdirSync(DIST, { recursive: true });

// 1. Chromium archive (prefixed folder for clean unpacking)
const chromiumPrefix = `StratTrader-v${ver}-chromium`;
const chromiumEntries = [];
for (const item of ["manifest.json", "README.md", "icons", "src"]) {
  collectFiles(path.join(ROOT, item), `${chromiumPrefix}/${item}`, chromiumEntries);
}
const chromiumZip = path.join(DIST, `${chromiumPrefix}.zip`);
writePosixZip(chromiumZip, chromiumEntries);

// 1b. Flat-root Chromium Store archive (required by Opera Add-ons, Microsoft Edge Add-ons & Chrome Web Store)
const storeChromiumEntries = [];
for (const item of ["manifest.json", "icons", "src"]) {
  collectFiles(path.join(ROOT, item), item, storeChromiumEntries);
}
const storeChromiumZip = path.join(DIST, `StratTrader-v${ver}-store-chromium.zip`);
writePosixZip(storeChromiumZip, storeChromiumEntries);

// 2. Firefox archive (flat root with manifest.json + gecko settings so Firefox loads the .zip directly!)
const firefoxManifest = {
  ...baseManifest,
  browser_specific_settings: {
    gecko: {
      id: "strattrader@stratlords.copilot",
      strict_min_version: "109.0",
      data_collection_permissions: {
        required: ["none"]
      }
    }
  }
};
const firefoxEntries = [
  { posixName: "manifest.json", data: JSON.stringify(firefoxManifest, null, 2) + "\n" }
];
for (const item of ["README.md", "icons", "src"]) {
  collectFiles(path.join(ROOT, item), item, firefoxEntries);
}
const firefoxZip = path.join(DIST, `StratTrader-v${ver}-firefox.zip`);
writePosixZip(firefoxZip, firefoxEntries);

for (const f of [chromiumZip, storeChromiumZip, firefoxZip]) {
  console.log(`${path.basename(f)} -> ${fs.statSync(f).size} bytes`);
}
