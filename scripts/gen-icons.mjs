#!/usr/bin/env node
/**
 * Generates Skribsto's placeholder app icons (no external dependencies).
 *
 * Design: rounded-square gradient tile with a cream manuscript page, three
 * text lines, and a brass quill stroke. Replace with real branding later via
 * `npm run tauri icon path/to/source.png` (regenerates all Tauri formats).
 *
 * Output: src-tauri/icons/{32x32,128x128,128x128@2x,icon}.png
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "src-tauri", "icons");

// ---------------------------------------------------------------- PNG encoder
let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter: none
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------- geometry
function insideRoundedRect(x, y, size, radius) {
  const qx = Math.abs(x - size / 2) - (size / 2 - radius);
  const qy = Math.abs(y - size / 2) - (size / 2 - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside <= radius;
}

function inRect(x, y, x0, y0, x1, y1) {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

const lerp = (a, b, t) => a + (b - a) * t;

/** Final RGBA color for a point in unit-ish coordinates (0..size). */
function shade(px, py, size) {
  // Background: rounded tile, vertical gradient slate → deep indigo.
  if (!insideRoundedRect(px, py, size, size * 0.22)) return [0, 0, 0, 0];
  const t = py / size;
  let r = lerp(30, 43, t);
  let g = lerp(34, 49, t);
  let b = lerp(46, 66, t);

  // Manuscript page.
  const pageX0 = size * 0.31, pageX1 = size * 0.69;
  const pageY0 = size * 0.2, pageY1 = size * 0.8;
  if (inRect(px, py, pageX0, pageY0, pageX1, pageY1)) {
    r = 239; g = 230; b = 210; // cream page
    // Three text lines.
    const lineX0 = size * 0.37, lineX1 = size * 0.63;
    const lineH = size * 0.028;
    for (const cy of [0.33, 0.43, 0.53]) {
      if (inRect(px, py, lineX0, size * cy - lineH / 2, lineX1, size * cy + lineH / 2)) {
        r = 190; g = 176; b = 148;
        break;
      }
    }
    // Brass quill stroke across the page.
    const penDist = distToSegment(
      px, py,
      size * 0.635, size * 0.28,
      size * 0.455, size * 0.74,
    );
    if (penDist <= size * 0.028) {
      r = 201; g = 168; b = 106; // brass #c9a86a
    }
  }
  return [r, g, b, 255];
}

function render(size) {
  const buf = Buffer.alloc(size * size * 4);
  const SUB = 3; // 3x3 supersampling for smooth edges
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SUB; sy++) {
        for (let sx = 0; sx < SUB; sx++) {
          const [cr, cg, cb, ca] = shade(
            x + (sx + 0.5) / SUB,
            y + (sy + 0.5) / SUB,
            size,
          );
          r += cr; g += cg; b += cb; a += ca;
        }
      }
      const n = SUB * SUB;
      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(r / n);
      buf[idx + 1] = Math.round(g / n);
      buf[idx + 2] = Math.round(b / n);
      buf[idx + 3] = Math.round(a / n);
    }
  }
  return buf;
}

// ----------------------------------------------------------------------- main
mkdirSync(outDir, { recursive: true });
const targets = [
  ["32x32.png", 32],
  ["128x128.png", 128],
  ["128x128@2x.png", 256],
  ["icon.png", 512],
];
for (const [name, size] of targets) {
  const file = join(outDir, name);
  writeFileSync(file, encodePng(size, render(size)));
  console.log(`wrote ${file} (${size}x${size})`);
}
console.log("Done. Replace with real branding via: npm run tauri icon <source.png>");
