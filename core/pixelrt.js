// core/pixelrt.js - PIXEL ART : petite toile, pixels nets (pas de lissage), palette limitee.
// Entree : une "scene" JSON. Sortie : { rgba, w, h, zoom } (le PNG est ecrit par index.js).
"use strict";
const { parseCouleur } = require("./commun");

const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]].map((r) => r.map((v) => (v + 0.5) / 16));

function rendre(scene) {
  const w = parseInt(scene.largeur || 64, 10), h = parseInt(scene.hauteur || 64, 10);
  if (!(w >= 1 && h >= 1 && w <= 1024 && h <= 1024)) throw new Error("pixel art : largeur/hauteur entre 1 et 1024 (conseille : 16 a 256)");
  const palette = scene.palette || {};
  const rgba = new Uint8Array(w * h * 4);

  // Resout une couleur : cle de palette ("a"), hex ("#RRGGBB"), ou "transparent" (efface).
  const col = (c) => {
    if (c === undefined || c === null) throw new Error("couleur manquante");
    const v = Object.prototype.hasOwnProperty.call(palette, c) ? palette[c] : c;
    const p = parseCouleur(v);
    return [p[0], p[1], p[2], Math.round(p[3] * 255)];
  };
  const fond = scene.fond === undefined ? "transparent" : scene.fond;
  const fondC = col(fond);
  for (let i = 0; i < w * h; i++) { rgba[i * 4] = fondC[0]; rgba[i * 4 + 1] = fondC[1]; rgba[i * 4 + 2] = fondC[2]; rgba[i * 4 + 3] = fondC[3]; }

  const dedans = (x, y) => x >= 0 && x < w && y >= 0 && y < h;
  const set = (x, y, c) => {
    x = Math.round(x); y = Math.round(y);
    if (!dedans(x, y)) return;
    const i = (y * w + x) * 4;
    rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = c[3];
  };
  const get = (x, y) => { const i = (y * w + x) * 4; return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]]; };
  const egal = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  const estFond = (p) => p[3] === 0 || (fondC[3] > 0 && egal(p, fondC));
  const pinceau = (x, y, c, e) => {
    if (e <= 1) return set(x, y, c);
    const d = Math.floor(e / 2);
    for (let j = -d; j < e - d; j++) for (let i = -d; i < e - d; i++) set(x + i, y + j, c);
  };

  function ligne(x1, y1, x2, y2, c, e) {
    x1 = Math.round(x1); y1 = Math.round(y1); x2 = Math.round(x2); y2 = Math.round(y2);
    const dx = Math.abs(x2 - x1), dy = -Math.abs(y2 - y1), sx = x1 < x2 ? 1 : -1, sy = y1 < y2 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      pinceau(x1, y1, c, e);
      if (x1 === x2 && y1 === y2) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x1 += sx; }
      if (e2 <= dx) { err += dx; y1 += sy; }
    }
  }

  // Forme "ellipse" generique : plein ou contour (1 pixel).
  function ellipse(cx, cy, rx, ry, c, plein) {
    cx = Math.round(cx); cy = Math.round(cy);
    const a = rx + 0.25, b = ry + 0.25, a2 = rx - 0.75, b2 = ry - 0.75;
    const ins = (dx, dy, A, B) => A > 0 && B > 0 && (dx * dx) / (A * A) + (dy * dy) / (B * B) <= 1;
    for (let dy = -Math.ceil(b); dy <= Math.ceil(b); dy++)
      for (let dx = -Math.ceil(a); dx <= Math.ceil(a); dx++)
        if (ins(dx, dy, a, b) && (plein || !ins(dx, dy, a2, b2))) set(cx + dx, cy + dy, c);
  }

  function polygone(pts, c, plein, e) {
    if (pts.length < 2) throw new Error("polygone : au moins 2 points");
    if (plein) {
      const ys = pts.map((p) => p[1]);
      for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(h - 1, Math.ceil(Math.max(...ys))); y++) {
        const sy = y + 0.5, xs = [];
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          if ((p[1] <= sy) !== (q[1] <= sy)) xs.push(p[0] + ((sy - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
        }
        xs.sort((u, v) => u - v);
        for (let k = 0; k + 1 < xs.length; k += 2)
          for (let x = Math.ceil(xs[k] - 0.5); x <= Math.floor(xs[k + 1] - 0.5); x++) set(x, y, c);
      }
    } else {
      for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; ligne(p[0], p[1], q[0], q[1], c, e); }
    }
  }

  function remplir(x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (!dedans(x, y)) return 0;
    const cible = get(x, y);
    if (egal(cible, c)) return 0;
    const pile = [[x, y]]; let n = 0;
    while (pile.length) {
      const [px, py] = pile.pop();
      if (!dedans(px, py) || !egal(get(px, py), cible)) continue;
      set(px, py, c); n++;
      pile.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
    }
    return n;
  }

  const OPS = {
    pixel: (o) => set(o.x, o.y, col(o.couleur)),
    // soit {couleur, points:[[x,y],..]} soit des triplets [x,y,couleur] dans "liste"
    pixels: (o) => {
      if (o.points) { const c = col(o.couleur); for (const [x, y] of o.points) set(x, y, c); }
      if (o.liste) for (const [x, y, cc] of o.liste) set(x, y, col(cc));
    },
    ligne: (o) => ligne(o.x1, o.y1, o.x2, o.y2, col(o.couleur), o.epaisseur || 1),
    rect: (o) => {
      const c = col(o.couleur), x0 = Math.round(o.x), y0 = Math.round(o.y), W = Math.round(o.largeur), H = Math.round(o.hauteur);
      const plein = o.plein !== false;
      for (let y = y0; y < y0 + H; y++) for (let x = x0; x < x0 + W; x++)
        if (plein || x === x0 || y === y0 || x === x0 + W - 1 || y === y0 + H - 1) set(x, y, c);
    },
    cercle: (o) => ellipse(o.cx, o.cy, o.r, o.r, col(o.couleur), o.plein !== false),
    ellipse: (o) => ellipse(o.cx, o.cy, o.rx, o.ry, col(o.couleur), o.plein !== false),
    polygone: (o) => polygone(o.points, col(o.couleur), o.plein !== false, o.epaisseur || 1),
    remplir: (o) => remplir(o.x, o.y, col(o.couleur)),
    // Degrade ou demi-teinte "tramee" entre 2 couleurs dans une zone (ciel, ombres...). sens: vertical | horizontal | uniforme
    trame: (o) => {
      const c1 = col(o.couleur1), c2 = col(o.couleur2), sens = o.sens || "vertical";
      const x0 = Math.round(o.x), y0 = Math.round(o.y), W = Math.round(o.largeur), H = Math.round(o.hauteur);
      for (let y = y0; y < y0 + H; y++) for (let x = x0; x < x0 + W; x++) {
        const t = sens === "uniforme" ? (o.niveau === undefined ? 0.5 : o.niveau) : sens === "horizontal" ? (x - x0 + 0.5) / W : (y - y0 + 0.5) / H;
        set(x, y, t > BAYER[((y % 4) + 4) % 4][((x % 4) + 4) % 4] ? c2 : c1);
      }
    },
    // Dessin a partir de texte. "." ou " " = vide. legende : {"a":"#ff0000", ...} (ou cles de la palette).
    sprite: (o) => {
      const leg = o.legende || {}, ech = Math.max(1, o.echelle || 1), lignes = o.lignes;
      const cache = {};
      lignes.forEach((l, j) => {
        const chars = [...(o.miroir ? [...l].reverse().join("") : l)];
        chars.forEach((ch, i) => {
          if (ch === "." || ch === " ") return;
          if (!cache[ch]) {
            const src = Object.prototype.hasOwnProperty.call(leg, ch) ? leg[ch] : ch;
            if (!Object.prototype.hasOwnProperty.call(leg, ch) && !Object.prototype.hasOwnProperty.call(palette, ch)) throw new Error("sprite : caractere '" + ch + "' absent de la legende");
            cache[ch] = col(src);
          }
          for (let dy = 0; dy < ech; dy++) for (let dx = 0; dx < ech; dx++) set(o.x + i * ech + dx, o.y + j * ech + dy, cache[ch]);
        });
      });
    },
    // Symetrie : recopie une moitie sur l'autre. axe "vertical" : gauche -> droite ; "horizontal" : haut -> bas. source "droite"/"bas" pour inverser.
    symetrie: (o) => {
      const x0 = Math.round(o.x || 0), y0 = Math.round(o.y || 0), W = Math.round(o.largeur || w - x0), H = Math.round(o.hauteur || h - y0);
      const inv = o.source === "droite" || o.source === "bas";
      if (o.axe === "horizontal") {
        for (let y = 0; y < Math.floor(H / 2); y++) for (let x = 0; x < W; x++) {
          const a = y0 + y, b = y0 + H - 1 - y;
          if (!inv) set(x0 + x, b, get(x0 + x, a)); else set(x0 + x, a, get(x0 + x, b));
        }
      } else {
        for (let x = 0; x < Math.floor(W / 2); x++) for (let y = 0; y < H; y++) {
          const a = x0 + x, b = x0 + W - 1 - x;
          if (!inv) set(b, y0 + y, get(a, y0 + y)); else set(a, y0 + y, get(b, y0 + y));
        }
      }
    },
    // Contour de 1 pixel autour de toutes les formes (pixels voisins du fond). diagonales:true pour 8 voisins.
    contour: (o) => {
      const c = col(o.couleur), voisins = o.diagonales ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
      const cibles = o.autour_de ? o.autour_de.map(col) : null; // si donne : contour seulement autour de ces couleurs
      const objet = (p) => !estFond(p) && (!cibles || cibles.some((t) => egal(p, t)));
      const aPoser = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!estFond(get(x, y))) continue;
        if (voisins.some(([dx, dy]) => dedans(x + dx, y + dy) && objet(get(x + dx, y + dy)))) aPoser.push([x, y]);
      }
      aPoser.forEach(([x, y]) => set(x, y, c));
    },
    // Copie une zone ailleurs (les pixels vides de la zone source ne sont pas copies). miroir:true pour retourner.
    copier: (o) => {
      const x0 = Math.round(o.x), y0 = Math.round(o.y), W = Math.round(o.largeur), H = Math.round(o.hauteur);
      const buf = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (dedans(x0 + x, y0 + y)) buf.push([x, y, get(x0 + x, y0 + y)]);
      for (const [x, y, p] of buf) if (p[3] > 0) set(o.vers_x + (o.miroir ? W - 1 - x : x), o.vers_y + y, p);
    },
  };

  const etapes = scene.etapes || [];
  etapes.forEach((e, i) => {
    const f = OPS[e.op];
    if (!f) throw new Error("etape " + (i + 1) + " : operation inconnue '" + e.op + "' (voir: node main.js aide art)");
    try { f(e); } catch (err) { throw new Error("etape " + (i + 1) + " (" + e.op + ") : " + err.message); }
  });

  const zoomAuto = Math.max(1, Math.floor(512 / Math.max(w, h)));
  return { rgba, w, h, zoom: zoomAuto, nbEtapes: etapes.length };
}

const AIDE = `PIXEL ART (mode "art") - petite toile (conseille 16 a 256), pixels nets, palette limitee.
Scene : {"mode":"art","nom":"...","largeur":64,"hauteur":64,"fond":"#87CEEB" | "transparent",
         "palette":{"a":"#000000","b":"#ff0000"},   (optionnel : permet d'ecrire "a" au lieu de "#000000")
         "etapes":[ {...}, ... ],                   (executees dans l'ordre, la derniere est au-dessus)
         "sortie":{"fichier":"nom","zoom":8}}       (optionnel : zoom auto pour une image lisible ~512px)
Couleurs : "#RRGGBB", "#RRGGBBAA", cle de palette, ou "transparent" (gomme). Origine (0,0) en haut a gauche.
Operations (champ "op") :
  pixel     {x,y,couleur}
  pixels    {couleur,points:[[x,y],...]}  ou  {liste:[[x,y,couleur],...]}
  ligne     {x1,y1,x2,y2,couleur,epaisseur?}
  rect      {x,y,largeur,hauteur,couleur,plein?:true}
  cercle    {cx,cy,r,couleur,plein?:true}
  ellipse   {cx,cy,rx,ry,couleur,plein?:true}
  polygone  {points:[[x,y],...],couleur,plein?:true,epaisseur?}
  remplir   {x,y,couleur}                 (seau de peinture, zone de meme couleur)
  trame     {x,y,largeur,hauteur,couleur1,couleur2,sens?:"vertical"|"horizontal"|"uniforme",niveau?:0..1}  (degrade tramé)
  sprite    {x,y,lignes:["..aa..",".abba."],legende:{"a":"#f00","b":"#00f"},echelle?:1,miroir?:false}  ("." = vide)
  symetrie  {axe:"vertical"|"horizontal",source?:"gauche"|"droite"|"haut"|"bas",x?,y?,largeur?,hauteur?}
  contour   {couleur,diagonales?:false,autour_de?:["#hex","cle"]}   (1 pixel autour des formes ; fond transparent ou uni ;
            autour_de = ne cerner que ces couleurs, sinon TOUT ce qui n'est pas du fond est cerne, trame comprise)
  copier    {x,y,largeur,hauteur,vers_x,vers_y,miroir?:false}`;

module.exports = { MODE: "art", rendre, aide: AIDE };
