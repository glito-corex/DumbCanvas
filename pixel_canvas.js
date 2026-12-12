// pixel_canvas.js - outil volontairement simple pour ChatGPT : il pose des pixels, rien d'autre.
// Node.js uniquement, aucune dependance. Chaque toile est gardee dans le dossier "canvases"
// a cote du script, donc chaque appel (nouveau processus) retrouve la toile active.
//
// MODE LENT  (1 pixel = 1 objet)  : design        -> [{"x":10,"y":20,"couleur":"#FF0000"}, ...]
// MODE RAPIDE (compact)           : design_fast   -> [{"couleur":"#FF0000","pixels":[[10,20],[11,20]]}, ...]
//                                                    (on peut aussi melanger des triplets [x, y, "#hex"])
// TOILES NOMMEES : new_canvas(l, h, fond, nom) / use_canvas(nom) / list_canvases() / delete_canvas(nom)
// BATCH : run(etapes) -> plusieurs commandes en un seul appel : [{"cmd":"design_fast","args":[[...]]}, ...]
//
// Ligne de commande (voir INSTRUCTIONS_CHATGPT.md pour le detail) :
//   node pixel_canvas.js new_canvas 256 256 "#FFFFFF" [nom]
//   node pixel_canvas.js design pixels.json              | design_json '<json>'
//   node pixel_canvas.js design_fast pixels.json         | design_fast_json '<json>'
//   node pixel_canvas.js run script.json                 | run_json '<json>'
//   node pixel_canvas.js use_canvas nom | list_canvases | delete_canvas nom
//   node pixel_canvas.js save_image [nom_fichier] [zoom]
//   node pixel_canvas.js clear_canvas | undo | get_pixel x y | canvas_info | preview [x y largeur hauteur]

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const DIR = path.join(__dirname, "canvases");
const CUR = path.join(__dirname, "current_canvas.txt");

function checkName(n) {
  n = String(n);
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(n)) throw new Error("nom de toile invalide (lettres, chiffres, _ et - seulement, 40 max) : " + n);
  return n;
}

function currentName() {
  try {
    const n = fs.readFileSync(CUR, "utf8").trim();
    if (/^[A-Za-z0-9_-]{1,40}$/.test(n)) return n;
  } catch (e) { /* pas encore de toile active */ }
  return "default";
}

const statePath = (n) => path.join(DIR, n + ".bin");
const prevPath = (n) => path.join(DIR, n + ".prev.bin");

function hexToRgb(couleur) {
  let c = String(couleur).trim().replace(/^#/, "");
  if (c.length === 3) c = c.split("").map((ch) => ch + ch).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(c)) throw new Error("couleur invalide (attendu #RRGGBB) : " + couleur);
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
}

function rgbToHex(r, g, b) {
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function filled(w, h, bg) {
  const data = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) { data[i * 3] = bg[0]; data[i * 3 + 1] = bg[1]; data[i * 3 + 2] = bg[2]; }
  return data;
}

function saveState(n, w, h, bg, data) {
  fs.mkdirSync(DIR, { recursive: true });
  const head = Buffer.alloc(11);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = bg[0]; head[9] = bg[1]; head[10] = bg[2];
  fs.writeFileSync(statePath(n), Buffer.concat([head, data]));
}

function loadState(n = currentName()) {
  if (!fs.existsSync(statePath(n))) {
    if (n !== "default") throw new Error("toile inconnue : " + n + " (voir list_canvases, ou la creer avec new_canvas)");
    new_canvas(256, 256, "#FFFFFF", "default");
  }
  const raw = fs.readFileSync(statePath(n));
  return { nom: n, w: raw.readUInt32BE(0), h: raw.readUInt32BE(4), bg: [raw[8], raw[9], raw[10]], data: Buffer.from(raw.subarray(11)) };
}

// Garde l'etat actuel de la toile pour pouvoir faire undo() (un seul niveau par toile).
function pushUndo(n) {
  if (fs.existsSync(statePath(n))) fs.copyFileSync(statePath(n), prevPath(n));
}

// Cree (ou ecrase) une toile de largeur x hauteur remplie de couleur_fond (hex), et la rend active.
// nom (optionnel) : nom de la toile ; sans nom, on reutilise la toile active.
function new_canvas(largeur = 256, hauteur = 256, couleur_fond = "#FFFFFF", nom) {
  const w = parseInt(largeur, 10), h = parseInt(hauteur, 10);
  if (!(w >= 1 && h >= 1)) throw new Error("largeur et hauteur doivent etre >= 1");
  const bg = hexToRgb(couleur_fond);
  const n = nom === undefined ? currentName() : checkName(nom);
  fs.mkdirSync(DIR, { recursive: true });
  pushUndo(n);
  saveState(n, w, h, bg, filled(w, h, bg));
  fs.writeFileSync(CUR, n);
  return "toile '" + n + "' " + w + "x" + h + " creee et active, fond " + couleur_fond;
}

// Choisit la toile active (elle doit exister).
function use_canvas(nom) {
  const n = checkName(nom);
  const s = loadState(n);
  fs.writeFileSync(CUR, n);
  return "toile active : '" + n + "' (" + s.w + "x" + s.h + ")";
}

// Liste toutes les toiles ('*' = toile active).
function list_canvases() {
  fs.mkdirSync(DIR, { recursive: true });
  const actif = currentName();
  const noms = fs.readdirSync(DIR).filter((f) => f.endsWith(".bin") && !f.endsWith(".prev.bin")).map((f) => f.slice(0, -4));
  if (!noms.length) return "aucune toile (new_canvas en cree une)";
  return noms.map((n) => {
    const raw = fs.readFileSync(statePath(n));
    return (n === actif ? "* " : "  ") + n + " " + raw.readUInt32BE(0) + "x" + raw.readUInt32BE(4);
  }).join("\n");
}

// Supprime une toile (et son undo).
function delete_canvas(nom) {
  const n = checkName(nom);
  if (!fs.existsSync(statePath(n))) throw new Error("toile inconnue : " + n);
  fs.unlinkSync(statePath(n));
  if (fs.existsSync(prevPath(n))) fs.unlinkSync(prevPath(n));
  if (currentName() === n && fs.existsSync(CUR)) fs.unlinkSync(CUR);
  return "toile '" + n + "' supprimee";
}

function setPixel(s, x, y, rgb) {
  if (x >= 0 && x < s.w && y >= 0 && y < s.h) {
    const i = (y * s.w + x) * 3;
    s.data[i] = rgb[0]; s.data[i + 1] = rgb[1]; s.data[i + 2] = rgb[2];
    return true;
  }
  return false;
}

function rapport(poses, hors) {
  let m = poses + " pixels poses, " + hors.n + " hors toile ignores";
  if (hors.n) m += " (ex: " + hors.ex.join(" ; ") + ")";
  return m;
}

// MODE LENT : pose chaque pixel de la liste [{x:int, y:int, couleur:"#RRGGBB"}] sur la toile (rien d'autre).
function design(pixels) {
  const s = loadState();
  pushUndo(s.nom);
  let poses = 0;
  const hors = { n: 0, ex: [] };
  for (const p of pixels) {
    const x = parseInt(p.x, 10), y = parseInt(p.y, 10);
    if (setPixel(s, x, y, hexToRgb(p.couleur))) poses++;
    else { hors.n++; if (hors.ex.length < 5) hors.ex.push(x + "," + y); }
  }
  saveState(s.nom, s.w, s.h, s.bg, s.data);
  return rapport(poses, hors);
}

// MODE RAPIDE : pose des pixels au format compact.
// Groupe : {couleur:"#hex", pixels:[[x,y],[x,y],...]}  |  Triplet : [x, y, "#hex"]  (les deux peuvent etre melanges).
function design_fast(liste) {
  const s = loadState();
  pushUndo(s.nom);
  let poses = 0;
  const hors = { n: 0, ex: [] };
  const un = (x, y, rgb) => {
    x = parseInt(x, 10); y = parseInt(y, 10);
    if (setPixel(s, x, y, rgb)) poses++;
    else { hors.n++; if (hors.ex.length < 5) hors.ex.push(x + "," + y); }
  };
  for (const item of liste) {
    if (Array.isArray(item)) un(item[0], item[1], hexToRgb(item[2]));
    else {
      const rgb = hexToRgb(item.couleur);
      for (const [x, y] of item.pixels) un(x, y, rgb);
    }
  }
  saveState(s.nom, s.w, s.h, s.bg, s.data);
  return rapport(poses, hors);
}

// Efface tout : remet toute la toile active a la couleur de fond.
function clear_canvas() {
  const s = loadState();
  pushUndo(s.nom);
  saveState(s.nom, s.w, s.h, s.bg, filled(s.w, s.h, s.bg));
  return "toile '" + s.nom + "' effacee";
}

// Annule la derniere action sur la toile active. Un seul niveau.
function undo() {
  const n = currentName();
  if (!fs.existsSync(prevPath(n))) return "rien a annuler";
  fs.copyFileSync(prevPath(n), statePath(n));
  fs.unlinkSync(prevPath(n));
  return "derniere action annulee sur '" + n + "'";
}

// Renvoie la couleur "#RRGGBB" du pixel (x, y).
function get_pixel(x, y) {
  const s = loadState();
  x = parseInt(x, 10); y = parseInt(y, 10);
  if (!(x >= 0 && x < s.w && y >= 0 && y < s.h)) throw new Error("pixel hors toile : " + x + "," + y);
  const i = (y * s.w + x) * 3;
  return rgbToHex(s.data[i], s.data[i + 1], s.data[i + 2]);
}

// Renvoie le nom, la taille, le fond de la toile active et le nombre de pixels differents du fond.
function canvas_info() {
  const s = loadState();
  let diff = 0;
  for (let i = 0; i < s.w * s.h; i++) {
    if (s.data[i * 3] !== s.bg[0] || s.data[i * 3 + 1] !== s.bg[1] || s.data[i * 3 + 2] !== s.bg[2]) diff++;
  }
  return "toile '" + s.nom + "' " + s.w + "x" + s.h + ", fond " + rgbToHex(...s.bg) + ", " + diff + " pixels poses (hors fond)";
}

// Affiche une zone en texte (une lettre par couleur + legende), max 64x64. Le fond = ".".
function preview(x = 0, y = 0, largeur = 64, hauteur = 64) {
  const s = loadState();
  x = parseInt(x, 10); y = parseInt(y, 10);
  const w = Math.min(parseInt(largeur, 10), 64, s.w - x), h = Math.min(parseInt(hauteur, 10), 64, s.h - y);
  if (!(w >= 1 && h >= 1 && x >= 0 && y >= 0)) throw new Error("zone invalide");
  const symboles = "#ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const legende = new Map();
  legende.set(rgbToHex(...s.bg), ".");
  const lignes = [];
  for (let j = y; j < y + h; j++) {
    let ligne = "";
    for (let i = x; i < x + w; i++) {
      const k = (j * s.w + i) * 3;
      const hex = rgbToHex(s.data[k], s.data[k + 1], s.data[k + 2]);
      if (!legende.has(hex)) legende.set(hex, symboles[(legende.size - 1) % symboles.length]);
      ligne += legende.get(hex);
    }
    lignes.push(ligne);
  }
  const leg = [...legende].map(([hex, sym]) => sym + "=" + hex).join("  ");
  return "toile '" + s.nom + "' zone x=" + x + " y=" + y + " " + w + "x" + h + "\n" + lignes.join("\n") + "\nlegende : " + leg;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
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

// Sauvegarde la toile active en PNG (nom_fichier.png, a cote du script sauf si chemin absolu), agrandie de zoom (1 a 32). Sans nom : nom de la toile.
function save_image(nom_fichier, zoom = 1) {
  const s = loadState();
  const z = Math.max(1, Math.min(32, parseInt(zoom, 10) || 1));
  let chemin = String(nom_fichier === undefined ? s.nom : nom_fichier);
  if (!chemin.toLowerCase().endsWith(".png")) chemin += ".png";
  if (!path.isAbsolute(chemin)) chemin = path.join(__dirname, chemin);
  const W = s.w * z, H = s.h * z;
  const rows = Buffer.alloc(H * (1 + W * 3));
  for (let Y = 0; Y < H; Y++) {
    const o = Y * (1 + W * 3);
    rows[o] = 0;
    const sy = Math.floor(Y / z);
    for (let X = 0; X < W; X++) {
      const si = (sy * s.w + Math.floor(X / z)) * 3;
      const d = o + 1 + X * 3;
      rows[d] = s.data[si]; rows[d + 1] = s.data[si + 1]; rows[d + 2] = s.data[si + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(chemin, png);
  return chemin;
}

const COMMANDES = { new_canvas, use_canvas, list_canvases, delete_canvas, design, design_fast, clear_canvas, undo, get_pixel, canvas_info, preview, save_image };

// BATCH : execute plusieurs commandes d'affilee, en un seul appel.
// etapes = [{"cmd":"new_canvas","args":[64,64,"#FFFFFF","maison"]}, {"cmd":"design_fast","args":[[{"couleur":"#F00","pixels":[[1,1]]}]]}, {"cmd":"save_image","args":["maison",4]}]
// S'arrete a la premiere erreur (les etapes deja faites restent appliquees).
function run(etapes) {
  if (!Array.isArray(etapes)) throw new Error("run attend une liste d'etapes [{cmd, args}, ...]");
  const sorties = [];
  for (let i = 0; i < etapes.length; i++) {
    const e = etapes[i] || {};
    const f = COMMANDES[e.cmd];
    if (!f) throw new Error("etape " + (i + 1) + " : commande inconnue '" + e.cmd + "'");
    try {
      sorties.push((i + 1) + ". " + e.cmd + " -> " + f(...(e.args || [])));
    } catch (err) {
      throw new Error("etape " + (i + 1) + " (" + e.cmd + ") : " + err.message + " | les etapes 1 a " + i + " sont deja appliquees");
    }
  }
  return sorties.join("\n");
}

module.exports = { ...COMMANDES, run };

function lireJson(fichier) {
  return JSON.parse(fs.readFileSync(fichier, "utf8").replace(/^﻿/, ""));
}

if (require.main === module) {
  const [cmd, ...a] = process.argv.slice(2);
  try {
    if (cmd === "design") console.log(design(lireJson(a[0])));
    else if (cmd === "design_json") console.log(design(JSON.parse(a[0])));
    else if (cmd === "design_fast") console.log(design_fast(lireJson(a[0])));
    else if (cmd === "design_fast_json") console.log(design_fast(JSON.parse(a[0])));
    else if (cmd === "run") console.log(run(lireJson(a[0])));
    else if (cmd === "run_json") console.log(run(JSON.parse(a[0])));
    else if (COMMANDES[cmd]) console.log(COMMANDES[cmd](...a));
    else console.log("commandes : new_canvas | use_canvas | list_canvases | delete_canvas | design | design_json | design_fast | design_fast_json | run | run_json | save_image | clear_canvas | undo | get_pixel | canvas_info | preview  (voir INSTRUCTIONS_CHATGPT.md)");
  } catch (e) {
    console.error("ERREUR : " + e.message);
    process.exit(1);
  }
}
