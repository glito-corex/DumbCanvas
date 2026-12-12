// core/commun.js - outils partages par pixelrt.js (pixel art) et pixelrl.js (rendu realiste).
// Couleurs, PNG, nombres aleatoires reproductibles, bruit.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a || 1e-9), 0, 1); return t * t * (3 - 2 * t); };

// "#RGB" | "#RRGGBB" | "#RRGGBBAA" | "transparent" -> [r,g,b,a] avec r,g,b en 0..255 et a en 0..1
function parseCouleur(c) {
  if (Array.isArray(c)) return [c[0], c[1], c[2], c.length > 3 ? c[3] : 1];
  let s = String(c).trim().toLowerCase();
  if (s === "transparent" || s === "none" || s === "aucun") return [0, 0, 0, 0];
  s = s.replace(/^#/, "");
  if (s.length === 3 || s.length === 4) s = s.split("").map((ch) => ch + ch).join("");
  if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) throw new Error("couleur invalide (attendu #RRGGBB ou #RRGGBBAA) : " + c);
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), s.length === 8 ? parseInt(s.slice(6, 8), 16) / 255 : 1];
}

const hex2 = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");
const versHex = (r, g, b) => "#" + hex2(r) + hex2(g) + hex2(b);

// Generateur aleatoire reproductible (meme graine = meme resultat).
function rng(graine = 1) {
  let a = (graine | 0) + 0x6d2b79f5;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Bruit de valeur 2D lisse (0..1), reproductible via la graine.
function fabriqueBruit(graine = 1) {
  const N = 256, perm = new Uint8Array(512), val = new Float32Array(N);
  const r = rng(graine);
  const idx = Array.from({ length: N }, (_, i) => i);
  for (let i = N - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = idx[i & 255];
  for (let i = 0; i < N; i++) val[i] = r();
  const f = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const bruit = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const X = xi & 255, Y = yi & 255;
    const a = val[perm[perm[X] + Y]], b = val[perm[perm[X + 1] + Y]];
    const c = val[perm[perm[X] + Y + 1]], d = val[perm[perm[X + 1] + Y + 1]];
    const u = f(xf), v = f(yf);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  };
  // fbm : plusieurs couches de bruit (octaves) pour un aspect naturel (nuages, roche, terrain)
  const fbm = (x, y, octaves = 4) => {
    let s = 0, amp = 0.5, fr = 1, tot = 0;
    for (let o = 0; o < octaves; o++) { s += amp * bruit(x * fr, y * fr); tot += amp; amp *= 0.5; fr *= 2; }
    return s / tot;
  };
  return { bruit, fbm };
}

function lireJson(fichier) {
  return JSON.parse(fs.readFileSync(fichier, "utf8").replace(/^﻿/, ""));
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(tag, body) {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(tag, "ascii"), body]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// Encode un buffer RGBA 8 bits (w*h*4) en PNG, avec agrandissement entier optionnel (zoom, sans lissage).
function encoderPNG(w, h, rgba, zoom = 1) {
  const z = Math.max(1, Math.min(64, Math.floor(zoom) || 1));
  const W = w * z, H = h * z;
  const stride = 1 + W * 4;
  const rows = Buffer.alloc(H * stride);
  for (let Y = 0; Y < H; Y++) {
    const o = Y * stride, sy = Math.floor(Y / z);
    for (let X = 0; X < W; X++) {
      const si = (sy * w + Math.floor(X / z)) * 4, d = o + 1 + X * 4;
      rows[d] = rgba[si]; rows[d + 1] = rgba[si + 1]; rows[d + 2] = rgba[si + 2]; rows[d + 3] = rgba[si + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows, { level: 6 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Ecrit le PNG. Chemin relatif -> dans le dossier "img" du projet. Renvoie le chemin complet.
function ecrirePNG(nomFichier, w, h, rgba, zoom, dossierParDefaut) {
  let chemin = String(nomFichier);
  if (!chemin.toLowerCase().endsWith(".png")) chemin += ".png";
  if (!path.isAbsolute(chemin)) chemin = path.join(dossierParDefaut, chemin);
  fs.mkdirSync(path.dirname(chemin), { recursive: true });
  fs.writeFileSync(chemin, encoderPNG(w, h, rgba, zoom));
  return chemin;
}

module.exports = { clamp, lerp, smoothstep, parseCouleur, versHex, rng, fabriqueBruit, lireJson, encoderPNG, ecrirePNG };
