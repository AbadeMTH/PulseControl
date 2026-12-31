'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

// Distance from point (px, py) to segment (ax, ay)-(bx, by)
function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const b = c1 / c2;
  return Math.hypot(px - (ax + b * vx), py - (ay + b * vy));
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Render crisp anti-aliased PulseControl icon: rounded obsidian squircle + cyan-to-emerald ring + pulse ECG wave
function renderIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const pulsePts = [
    [-0.58, 0.04],
    [-0.30, 0.04],
    [-0.18, -0.22],
    [-0.04, 0.34],
    [0.14, -0.44],
    [0.28, 0.16],
    [0.38, 0.04],
    [0.58, 0.04],
  ];

  const aa = 2.0 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Normalized coords in [-1, 1]
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;

      // Rounded square SDF (squircle-like)
      const rad = 0.28;
      const half = 0.90 - rad;
      const qx = Math.abs(nx) - half;
      const qy = Math.abs(ny) - half;
      const boxDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
      const bgAlpha = 1 - smoothstep(-aa, aa, boxDist);

      if (bgAlpha <= 0.001) continue;

      // Gradient obsidian background with subtle cyan/emerald ambient glow
      const gradT = clamp((nx + ny + 2) / 4, 0, 1);
      let r = 10 + 9 * gradT;
      let g = 16 + 14 * gradT;
      let b = 30 + 18 * gradT;

      // Soft inner radial glow
      const radial = Math.hypot(nx, ny);
      const glow = Math.exp(-radial * radial * 2.8) * 0.25;
      r += 6 * glow;
      g += 182 * glow;
      b += 212 * glow;

      // Outer luminous border of squircle
      const borderBand = 1 - smoothstep(0.012, 0.038 + aa, Math.abs(boxDist + 0.025));
      if (borderBand > 0) {
        const bt = clamp((nx - ny + 2) / 4, 0, 1);
        const br = 6 * (1 - bt) + 16 * bt;
        const bg = 182 * (1 - bt) + 185 * bt;
        const bb = 212 * (1 - bt) + 129 * bt;
        const a = borderBand * 0.85;
        r = r * (1 - a) + br * a;
        g = g * (1 - a) + bg * a;
        b = b * (1 - a) + bb * a;
      }

      // Inner circular halo ring
      const ringDist = Math.abs(radial - 0.66);
      const ringAlpha = (1 - smoothstep(0.018, 0.036 + aa, ringDist)) * 0.35;
      if (ringAlpha > 0) {
        r = r * (1 - ringAlpha) + 34 * ringAlpha;
        g = g * (1 - ringAlpha) + 211 * ringAlpha;
        b = b * (1 - ringAlpha) + 238 * ringAlpha;
      }

      // ECG Pulse waveform
      let minSeg = 99;
      for (let i = 0; i < pulsePts.length - 1; i++) {
        const d = distToSegment(nx, ny, pulsePts[i][0], pulsePts[i][1], pulsePts[i + 1][0], pulsePts[i + 1][1]);
        if (d < minSeg) minSeg = d;
      }
      // Subtle pulse glow
      const pulseGlow = Math.exp(-minSeg * minSeg * 90) * 0.45;
      r += 6 * pulseGlow;
      g += 212 * pulseGlow;
      b += 200 * pulseGlow;

      const strokeHalf = size <= 24 ? 0.075 : 0.052;
      const strokeAlpha = 1 - smoothstep(strokeHalf - aa, strokeHalf + aa, minSeg);
      if (strokeAlpha > 0) {
        const pt = clamp((nx + 0.6) / 1.2, 0, 1);
        const sr = 34 * (1 - pt) + 52 * pt;
        const sg = 211 * (1 - pt) + 245 * pt;
        const sb = 238 * (1 - pt) + 172 * pt;
        r = r * (1 - strokeAlpha) + sr * strokeAlpha;
        g = g * (1 - strokeAlpha) + sg * strokeAlpha;
        b = b * (1 - strokeAlpha) + sb * strokeAlpha;
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(clamp(r, 0, 255));
      rgba[idx + 1] = Math.round(clamp(g, 0, 255));
      rgba[idx + 2] = Math.round(clamp(b, 0, 255));
      rgba[idx + 3] = Math.round(clamp(bgAlpha * 255, 0, 255));
    }
  }
  return encodePng(size, size, rgba);
}

function buildIco(sizes) {
  const pngs = sizes.map((s) => ({ size: s, buf: renderIconPng(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: ICO
  header.writeUInt16LE(pngs.length, 4);

  const entries = [];
  let offset = 6 + pngs.length * 16;
  for (const item of pngs) {
    const entry = Buffer.alloc(16);
    entry[0] = item.size >= 256 ? 0 : item.size;
    entry[1] = item.size >= 256 ? 0 : item.size;
    entry[2] = 0; // palette
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(item.buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += item.buf.length;
  }

  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]);
}

const projectRoot = path.resolve(__dirname, '..');
const buildDir = path.join(projectRoot, 'build');
const rendererDir = path.join(projectRoot, 'src', 'renderer');
fs.mkdirSync(buildDir, { recursive: true });

const icoBuf = buildIco([256, 128, 64, 48, 32, 16]);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuf);

const png256 = renderIconPng(256);
fs.writeFileSync(path.join(rendererDir, 'icon.png'), png256);

console.log(`Generated build/icon.ico (${icoBuf.length} bytes) and src/renderer/icon.png (${png256.length} bytes).`);
