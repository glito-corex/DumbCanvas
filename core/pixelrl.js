// core/pixelrl.js - PIXEL REEL : rendu realiste en haute resolution.
// Formes lissees (anti-aliasing), degrades, ombres, flou, lumiere, bruit/texture, effets photo.
// Entree : une "scene" JSON. Sortie : { rgba, w, h, zoom } (le PNG est ecrit par index.js).
"use strict";
const { clamp, lerp, smoothstep, parseCouleur, rng, fabriqueBruit } = require("./commun");

const BLEND = {
  normal: null,
  multiplier: (d, s) => d * s,
  ecran: (d, s) => 1 - (1 - d) * (1 - s),
  addition: (d, s) => Math.min(1, d + s),
  superposition: (d, s) => (d < 0.5 ? 2 * d * s : 1 - 2 * (1 - d) * (1 - s)),
  eclaircir: (d, s) => Math.max(d, s),
  assombrir: (d, s) => Math.min(d, s),
};

// ---------- flou gaussien (3 passes de flou "boite") sur un tableau entrelace de ch canaux ----------
function passeBoite(src, dst, n, ch, pasLigne, pasPixel, lignes, r) {
  const fen = 2 * r + 1;
  for (let l = 0; l < lignes; l++) for (let c = 0; c < ch; c++) {
    const base = l * pasLigne + c;
    let somme = 0;
    for (let k = -r; k <= r; k++) somme += src[base + Math.min(Math.max(k, 0), n - 1) * pasPixel];
    for (let i = 0; i < n; i++) {
      dst[base + i * pasPixel] = somme / fen;
      somme += src[base + Math.min(i + r + 1, n - 1) * pasPixel] - src[base + Math.max(i - r, 0) * pasPixel];
    }
  }
}
function flouGauss(data, w, h, ch, sigma) {
  if (!(sigma >= 0.3)) return;
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  const tmp = new Float32Array(data.length);
  for (let k = 0; k < 3; k++) {
    passeBoite(data, tmp, w, ch, w * ch, ch, h, r);
    passeBoite(tmp, data, h, ch, ch, w * ch, w, r);
  }
}

// ---------- chemins : courbes de Bezier, splines, conversion en listes de points ----------
function bezier(p0, c1, c2, p3, out) {
  const d = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);
  const n = Math.max(4, Math.min(200, Math.ceil((d(p0, c1) + d(c1, c2) + d(c2, p3)) / 2)));
  for (let i = 1; i <= n; i++) {
    const t = i / n, m = 1 - t, a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, e = t * t * t;
    out.push([a * p0[0] + b * c1[0] + c * c2[0] + e * p3[0], a * p0[1] + b * c1[1] + c * c2[1] + e * p3[1]]);
  }
}
function spline(points, ferme, tension) {
  const n = points.length;
  if (n < 3) return points.map((p) => [p[0], p[1]]);
  const P = (i) => (ferme ? points[((i % n) + n) % n] : points[Math.max(0, Math.min(n - 1, i))]);
  const out = [[points[0][0], points[0][1]]], k = (tension === undefined ? 1 : tension) / 6;
  for (let i = 0; i < (ferme ? n : n - 1); i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    bezier(p1, [p1[0] + (p2[0] - p0[0]) * k, p1[1] + (p2[1] - p0[1]) * k], [p2[0] - (p3[0] - p1[0]) * k, p2[1] - (p3[1] - p1[1]) * k], p2, out);
  }
  if (ferme) out.pop();
  return out;
}
// Rend un contour irregulier (rochers, montagnes) : coupe chaque bord en petits segments et les decale avec du bruit.
// Le bruit depend de la position, donc deux formes qui se touchent restent collees.
function rugueux(pts, amp, pas, graine, bornes) {
  const n = fabriqueBruit(graine || 1).bruit, ech = pas * 3, out = [];
  // les points poses sur le bord de la toile ne bougent pas (sinon des bandes vides apparaissent sur les cotes)
  const fixe = (x, y) => bornes && (x <= 0.5 || y <= 0.5 || x >= bornes[0] - 0.5 || y >= bornes[1] - 0.5);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy);
    const k = Math.max(1, Math.round(L / pas)), nx = L ? -dy / L : 0, ny = L ? dx / L : 0;
    for (let j = 0; j < k; j++) {
      const x = a[0] + (dx * j) / k, y = a[1] + (dy * j) / k;
      const d = fixe(x, y) ? 0 : (n(x / ech + 11.3, y / ech + 7.7) * 2 - 1) * amp + (n(x / (ech / 3) + 3.1, y / (ech / 3) + 9.2) * 2 - 1) * amp * 0.4;
      out.push([x + nx * d, y + ny * d]);
    }
  }
  return out;
}
function rugosite(pts, o, bornes) {
  const R = typeof o.rugosite === "number" ? { amplitude: o.rugosite } : o.rugosite;
  return R ? rugueux(pts, R.amplitude === undefined ? 4 : R.amplitude, R.pas || 10, R.graine, bornes) : pts;
}

// Eclairage directionnel : donne du volume a un remplissage. Hauteur = bord arrondi (masque flou) + bosses (bruit).
function appliquerRelief(fn, R, Mb, sig) {
  const th = ((R.angle === undefined ? -135 : R.angle) * Math.PI) / 180, el = ((R.elevation === undefined ? 45 : R.elevation) * Math.PI) / 180;
  const lx = Math.cos(th) * Math.cos(el), ly = Math.sin(th) * Math.cos(el), lz = Math.sin(el);
  const I = R.intensite === undefined ? 0.5 : R.intensite, gb = (R.bord_hauteur === undefined ? 1 : R.bord_hauteur) * sig * 2.5;
  const B = R.bruit, nz = B ? fabriqueBruit(B.graine || 1) : null, ech = B ? B.echelle || 30 : 1;
  const ex = B ? B.echelle_x || ech : 1, ey = B ? B.echelle_y || ech : 1, oct = B ? B.octaves || 3 : 1, nh = B && B.hauteur !== undefined ? B.hauteur : 1.5, e = Math.max(0.5, ech * 0.04);
  const hm = (x, y) => { if (!Mb) return 0; const i = x - Mb.x0, j = y - Mb.y0; return i < 0 || j < 0 || i >= Mb.w || j >= Mb.h ? 0 : Mb.m[j * Mb.w + i]; };
  return (x, y, out) => {
    fn(x, y, out);
    let gx = 0, gy = 0;
    if (Mb) { const ix = Math.floor(x), iy = Math.floor(y); gx = (hm(ix + 1, iy) - hm(ix - 1, iy)) * 0.5 * gb; gy = (hm(ix, iy + 1) - hm(ix, iy - 1)) * 0.5 * gb; }
    if (nz) {
      gx += ((nz.fbm((x + e) / ex, y / ey, oct) - nz.fbm((x - e) / ex, y / ey, oct)) / (2 * e)) * ech * nh;
      gy += ((nz.fbm(x / ex, (y + e) / ey, oct) - nz.fbm(x / ex, (y - e) / ey, oct)) / (2 * e)) * ech * nh;
    }
    const nl = (-gx * lx - gy * ly + lz) / Math.sqrt(gx * gx + gy * gy + 1), m = 1 + clamp((nl - lz) * 2 * I, -0.9, 0.9);
    out[0] = clamp(out[0] * m, 0, 1); out[1] = clamp(out[1] * m, 0, 1); out[2] = clamp(out[2] * m, 0, 1);
  };
}

function cheminVersSubs(d) {
  if (!Array.isArray(d) || !d.length) throw new Error("chemin : 'd' doit etre une liste de commandes [[\"M\",x,y],[\"L\",x,y],[\"Q\",cx,cy,x,y],[\"C\",x1,y1,x2,y2,x,y],[\"Z\"]]");
  const subs = []; let cur = null, pos = [0, 0], debut = [0, 0];
  for (const s of d) {
    const k = String(s[0]).toUpperCase();
    if (k === "M") { pos = [s[1], s[2]]; debut = pos; cur = { pts: [pos], ferme: false }; subs.push(cur); continue; }
    if (!cur) throw new Error("chemin : doit commencer par M (et un nouveau M apres Z)");
    if (k === "L") { pos = [s[1], s[2]]; cur.pts.push(pos); }
    else if (k === "H") { pos = [s[1], pos[1]]; cur.pts.push(pos); }
    else if (k === "V") { pos = [pos[0], s[1]]; cur.pts.push(pos); }
    else if (k === "Q") {
      const q = [s[1], s[2]], p3 = [s[3], s[4]];
      bezier(pos, [pos[0] + (2 / 3) * (q[0] - pos[0]), pos[1] + (2 / 3) * (q[1] - pos[1])], [p3[0] + (2 / 3) * (q[0] - p3[0]), p3[1] + (2 / 3) * (q[1] - p3[1])], p3, cur.pts);
      pos = p3;
    } else if (k === "C") { const p3 = [s[5], s[6]]; bezier(pos, [s[1], s[2]], [s[3], s[4]], p3, cur.pts); pos = p3; }
    else if (k === "Z") { cur.ferme = true; pos = debut; cur = null; }
    else throw new Error("chemin : commande inconnue '" + s[0] + "' (M L H V Q C Z)");
  }
  return subs;
}

// ---------- remplissages : couleur unie, degrade lineaire / radial, bruit ----------
function faireStops(spec) {
  let st = spec.stops;
  if (!st) {
    if (spec.couleur1 === undefined || spec.couleur2 === undefined) throw new Error("degrade : 'stops' ou 'couleur1'+'couleur2' requis");
    st = [[0, spec.couleur1], [1, spec.couleur2]];
  }
  const A = st.map(([p, c]) => { const q = parseCouleur(c); return [p, (q[0] / 255) * q[3], (q[1] / 255) * q[3], (q[2] / 255) * q[3], q[3]]; }).sort((u, v) => u[0] - v[0]);
  return (t, out) => {
    let a, b, u = 0;
    if (t <= A[0][0]) a = b = A[0];
    else if (t >= A[A.length - 1][0]) a = b = A[A.length - 1];
    else {
      let k = 0; while (A[k + 1][0] <= t) k++;
      a = A[k]; b = A[k + 1]; u = (t - a[0]) / (b[0] - a[0] || 1e-9);
    }
    const al = lerp(a[4], b[4], u);
    if (al > 0) { out[0] = lerp(a[1], b[1], u) / al; out[1] = lerp(a[2], b[2], u) / al; out[2] = lerp(a[3], b[3], u) / al; } else { out[0] = out[1] = out[2] = 0; }
    out[3] = al;
  };
}

function faireRemplissage(spec, texture) {
  let fn;
  if (typeof spec === "string" || Array.isArray(spec)) {
    const c = parseCouleur(spec), r = c[0] / 255, g = c[1] / 255, b = c[2] / 255, a = c[3];
    fn = (x, y, out) => { out[0] = r; out[1] = g; out[2] = b; out[3] = a; };
  } else if (spec && spec.type === "lineaire") {
    const st = faireStops(spec), x1 = spec.x1, y1 = spec.y1, dx = spec.x2 - x1, dy = spec.y2 - y1, L2 = dx * dx + dy * dy || 1;
    fn = (x, y, out) => st(((x - x1) * dx + (y - y1) * dy) / L2, out);
  } else if (spec && spec.type === "radial") {
    const st = faireStops(spec), cx = spec.cx, cy = spec.cy, R = spec.r, foc = spec.fx !== undefined;
    const fx = foc ? spec.fx : cx, fy = foc ? spec.fy : cy, ccx = cx - fx, ccy = cy - fy, C = ccx * ccx + ccy * ccy - R * R;
    fn = (x, y, out) => {
      if (!foc) return st(Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / R, out);
      const dx = x - fx, dy = y - fy, A = dx * dx + dy * dy;
      if (A < 1e-9) return st(0, out);
      const B = dx * ccx + dy * ccy, s = (B + Math.sqrt(Math.max(B * B - A * C, 0))) / A;
      st(s > 0 ? 1 / s : 1, out);
    };
  } else if (spec && spec.type === "bruit") {
    const st = faireStops(spec), n = fabriqueBruit(spec.graine || 1), ech = spec.echelle || 40, ex = spec.echelle_x || ech, ey = spec.echelle_y || ech, oct = spec.octaves || 4, ctr = spec.contraste || 2, douc = spec.douceur === undefined ? 0.1 : spec.douceur;
    fn = (x, y, out) => {
      const v = n.fbm(x / ex, y / ey, oct);
      st(spec.seuil !== undefined ? smoothstep(spec.seuil - douc, spec.seuil + douc, v) : clamp((v - 0.5) * ctr + 0.5, 0, 1), out);
    };
  } else throw new Error("remplissage invalide : une couleur, ou {type:'lineaire'|'radial'|'bruit', ...}");
  if (texture) {
    const n = fabriqueBruit(texture.graine || 1), ech = texture.echelle || 6, ex = texture.echelle_x || ech, ey = texture.echelle_y || ech, force = texture.force === undefined ? 0.2 : texture.force, oct = texture.octaves || 3, base = fn;
    fn = (x, y, out) => {
      base(x, y, out);
      const m = 1 + force * (n.fbm(x / ex, y / ey, oct) - 0.5) * 2;
      out[0] = clamp(out[0] * m, 0, 1); out[1] = clamp(out[1] * m, 0, 1); out[2] = clamp(out[2] * m, 0, 1);
    };
  }
  return fn;
}

function rendre(scene) {
  const w = parseInt(scene.largeur || 800, 10), h = parseInt(scene.hauteur || 600, 10);
  if (!(w >= 1 && h >= 1 && w <= 3000 && h <= 3000 && w * h <= 6000000)) throw new Error("pixel reel : largeur/hauteur entre 1 et 3000 (6 millions de pixels max)");
  const buf = new Float32Array(w * h * 4); // RGBA 0..1, couleurs "premultipliees" par l'alpha

  // ---------- masques (couverture 0..1 d'une forme, avec bords lisses) ----------
  const bornes = (bb, pad, marge) => {
    const x0 = Math.max(-marge, Math.floor(bb[0] - pad)), y0 = Math.max(-marge, Math.floor(bb[1] - pad));
    const x1 = Math.min(w + marge, Math.ceil(bb[2] + pad)), y1 = Math.min(h + marge, Math.ceil(bb[3] + pad));
    return x1 > x0 && y1 > y0 ? { x0, y0, w: x1 - x0, h: y1 - y0, m: new Float32Array((x1 - x0) * (y1 - y0)) } : null;
  };
  const bbPoints = (subs) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const s of subs) for (const p of s.pts) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); }
    return [a, b, c, d];
  };
  function masqueSDF(bb, sdf, e, marge) { // e === null : interieur ; sinon : contour d'epaisseur e
    const M = bornes(bb, 1 + (e === null ? 0 : e / 2), marge);
    if (!M) return null;
    for (let y = 0; y < M.h; y++) for (let x = 0; x < M.w; x++) {
      let sd = sdf(M.x0 + x + 0.5, M.y0 + y + 0.5);
      if (e !== null) sd = Math.abs(sd) - e / 2;
      const c = 0.5 - sd;
      M.m[y * M.w + x] = c <= 0 ? 0 : c >= 1 ? 1 : c;
    }
    return M;
  }
  function masquePoly(subs, regle, marge) {
    const M = bornes(bbPoints(subs), 1, marge);
    if (!M) return null;
    const SUB = 8, wgt = 1 / SUB, cov = new Float32Array(M.w + 2), diff = new Float32Array(M.w + 2), edges = [];
    for (const s of subs) for (let i = 0; i < s.pts.length; i++) {
      const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length];
      if (a[1] !== b[1]) edges.push([a[0] - M.x0, a[1] - M.y0, b[0] - M.x0, b[1] - M.y0]);
    }
    const ajout = (xa, xb) => {
      xa = Math.max(xa, 0); xb = Math.min(xb, M.w);
      if (xb <= xa) return;
      const ia = Math.floor(xa), ib = Math.floor(xb);
      if (ia === ib) cov[ia] += (xb - xa) * wgt;
      else { cov[ia] += (ia + 1 - xa) * wgt; cov[ib] += (xb - ib) * wgt; diff[ia + 1] += wgt; diff[ib] -= wgt; }
    };
    for (let y = 0; y < M.h; y++) {
      cov.fill(0); diff.fill(0);
      for (let s = 0; s < SUB; s++) {
        const sy = y + (s + 0.5) / SUB, xs = [];
        for (const e of edges) if ((e[1] <= sy) !== (e[3] <= sy)) xs.push([e[0] + ((sy - e[1]) * (e[2] - e[0])) / (e[3] - e[1]), e[3] > e[1] ? 1 : -1]);
        if (xs.length < 2) continue;
        xs.sort((p, q) => p[0] - q[0]);
        let wind = 0;
        for (let k = 0; k < xs.length - 1; k++) {
          wind += xs[k][1];
          if (regle === "pair" ? k % 2 === 0 : wind !== 0) ajout(xs[k][0], xs[k + 1][0]);
        }
      }
      let run = 0;
      for (let i = 0; i < M.w; i++) { run += diff[i]; const v = cov[i] + run; M.m[y * M.w + i] = v > 1 ? 1 : v; }
    }
    return M;
  }
  function masqueTrait(subs, e, marge) { // trait d'epaisseur e le long des points (bouts arrondis)
    const M = bornes(bbPoints(subs), e / 2 + 1, marge);
    if (!M) return null;
    const r = e / 2;
    for (const s of subs) {
      const n = s.pts.length, nb = s.ferme ? n : n - 1;
      for (let i = 0; i < Math.max(nb, 1); i++) {
        const a = s.pts[i], b = s.pts[(i + 1) % n], vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
        const xa = Math.max(M.x0, Math.floor(Math.min(a[0], b[0]) - r - 1)), xb = Math.min(M.x0 + M.w, Math.ceil(Math.max(a[0], b[0]) + r + 1));
        const ya = Math.max(M.y0, Math.floor(Math.min(a[1], b[1]) - r - 1)), yb = Math.min(M.y0 + M.h, Math.ceil(Math.max(a[1], b[1]) + r + 1));
        for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) {
          const px = x + 0.5 - a[0], py = y + 0.5 - a[1], t = L2 ? clamp((px * vx + py * vy) / L2, 0, 1) : 0;
          const dx = px - vx * t, dy = py - vy * t, c = 0.5 - (Math.sqrt(dx * dx + dy * dy) - r);
          if (c > 0) { const k = (y - M.y0) * M.w + (x - M.x0); const v = c > 1 ? 1 : c; if (v > M.m[k]) M.m[k] = v; }
        }
      }
    }
    return M;
  }
  function flouMasque(M, sigma) {
    if (!M || !(sigma >= 0.3)) return M;
    const pad = Math.ceil(3 * sigma), W = M.w + 2 * pad, H = M.h + 2 * pad, m = new Float32Array(W * H);
    for (let y = 0; y < M.h; y++) m.set(M.m.subarray(y * M.w, (y + 1) * M.w), (y + pad) * W + pad);
    flouGauss(m, W, H, 1, sigma);
    return { x0: M.x0 - pad, y0: M.y0 - pad, w: W, h: H, m };
  }

  // ---------- composition d'un masque rempli sur la toile ----------
  const sortie = [0, 0, 0, 0];
  function composer(M, fn, opac, melange, ox, oy) {
    if (!M) return;
    const mode = BLEND[melange === undefined ? "normal" : melange];
    if (mode === undefined) throw new Error("melange inconnu '" + melange + "' (normal, multiplier, ecran, addition, superposition, eclaircir, assombrir)");
    for (let j = 0; j < M.h; j++) {
      const y = M.y0 + j + oy;
      if (y < 0 || y >= h) continue;
      for (let i = 0; i < M.w; i++) {
        const cov = M.m[j * M.w + i];
        if (cov < 0.002) continue;
        const x = M.x0 + i + ox;
        if (x < 0 || x >= w) continue;
        fn(M.x0 + i + 0.5, M.y0 + j + 0.5, sortie);
        const sa = sortie[3] * cov * opac;
        if (sa <= 0) continue;
        let r = sortie[0], g = sortie[1], b = sortie[2];
        const di = (y * w + x) * 4, da = buf[di + 3];
        if (mode && da > 0) {
          const dr = buf[di] / da, dg = buf[di + 1] / da, db = buf[di + 2] / da;
          r = (1 - da) * r + da * mode(dr, r); g = (1 - da) * g + da * mode(dg, g); b = (1 - da) * b + da * mode(db, b);
        }
        buf[di] = r * sa + buf[di] * (1 - sa); buf[di + 1] = g * sa + buf[di + 1] * (1 - sa); buf[di + 2] = b * sa + buf[di + 2] * (1 - sa);
        buf[di + 3] = sa + da * (1 - sa);
      }
    }
  }

  // Applique les options communes a toutes les formes : remplissage/couleur, contour, opacite, melange, flou, ombre, texture.
  function forme(o, geom) {
    const opac = o.opacite === undefined ? 1 : o.opacite, spec = o.remplissage !== undefined ? o.remplissage : o.couleur;
    const flou = o.flou || 0, ombre = o.ombre;
    const marge = Math.ceil(3 * Math.max(flou, o.relief ? (o.relief.bord === undefined ? 10 : o.relief.bord) : 0, ombre ? ombre.flou === undefined ? 6 : ombre.flou : 0)) + (ombre ? Math.ceil(Math.max(Math.abs(ombre.dx === undefined ? 4 : ombre.dx), Math.abs(ombre.dy === undefined ? 4 : ombre.dy))) : 0);
    let fill = spec !== undefined && spec !== "aucun" ? geom.remplissage(marge) : null;
    let trait = o.contour && geom.trait ? geom.trait(o.contour.epaisseur || 1, marge) : null;
    if (spec === undefined && !o.contour) throw new Error("couleur (ou remplissage / contour) requis");
    if (flou > 0) { fill = flouMasque(fill, flou); trait = flouMasque(trait, flou); }
    if (ombre) {
      const base = fill || trait, dx = Math.round(ombre.dx === undefined ? 4 : ombre.dx), dy = Math.round(ombre.dy === undefined ? 4 : ombre.dy);
      const S = flouMasque(base, ombre.flou === undefined ? 6 : ombre.flou);
      composer(S, faireRemplissage(ombre.couleur || "#000000"), ombre.opacite === undefined ? 0.4 : ombre.opacite, "normal", dx, dy);
    }
    if (fill) {
      let fn = faireRemplissage(spec, o.texture);
      if (o.relief) { const sig = o.relief.bord === undefined ? 10 : o.relief.bord; fn = appliquerRelief(fn, o.relief, sig >= 0.3 ? flouMasque(fill, sig) : null, sig >= 0.3 ? sig : 1); }
      composer(fill, fn, opac, o.melange, 0, 0);
    }
    if (trait) composer(trait, faireRemplissage(o.contour.remplissage !== undefined ? o.contour.remplissage : o.contour.couleur), opac, o.melange, 0, 0);
  }

  // Geometries a distance signee (cercle, ellipse, rectangle, ligne)
  const geomSDF = (bb, sdf) => ({ remplissage: (m) => masqueSDF(bb, sdf, null, m), trait: (e, m) => masqueSDF(bb, sdf, e, m) });
  const geomSubs = (subs, regle, remplirDedans) => ({
    remplissage: (m) => (remplirDedans ? masquePoly(subs, regle, m) : masqueTrait(subs, 0, m)),
    trait: (e, m) => masqueTrait(subs, e, m),
  });
  const rot = (cx, cy, ang) => { const c = Math.cos(-ang), s = Math.sin(-ang); return (px, py) => [(px - cx) * c - (py - cy) * s, (px - cx) * s + (py - cy) * c]; };

  const OPS = {
    rect: (o) => {
      const W = o.largeur, H = o.hauteur, cx = o.x + W / 2, cy = o.y + H / 2, bx = W / 2, by = H / 2, r = Math.min(o.rayon || 0, bx, by), ang = ((o.angle || 0) * Math.PI) / 180, loc = rot(cx, cy, ang);
      const sdf = (px, py) => { const [lx, ly] = loc(px, py), qx = Math.abs(lx) - bx + r, qy = Math.abs(ly) - by + r; return Math.sqrt(Math.max(qx, 0) ** 2 + Math.max(qy, 0) ** 2) + Math.min(Math.max(qx, qy), 0) - r; };
      const R = Math.sqrt(bx * bx + by * by);
      forme(o, geomSDF(ang ? [cx - R, cy - R, cx + R, cy + R] : [o.x, o.y, o.x + W, o.y + H], sdf));
    },
    cercle: (o) => forme(o, geomSDF([o.cx - o.r, o.cy - o.r, o.cx + o.r, o.cy + o.r], (px, py) => Math.sqrt((px - o.cx) ** 2 + (py - o.cy) ** 2) - o.r)),
    ellipse: (o) => {
      const rx = o.rx, ry = o.ry, loc = rot(o.cx, o.cy, ((o.angle || 0) * Math.PI) / 180), R = Math.max(rx, ry);
      const sdf = (px, py) => {
        const [lx, ly] = loc(px, py), k0 = Math.sqrt((lx / rx) ** 2 + (ly / ry) ** 2), k1 = Math.sqrt((lx / (rx * rx)) ** 2 + (ly / (ry * ry)) ** 2);
        return k1 < 1e-12 ? -Math.min(rx, ry) : (k0 * (k0 - 1)) / k1;
      };
      forme(o, geomSDF([o.cx - R, o.cy - R, o.cx + R, o.cy + R], sdf));
    },
    ligne: (o) => {
      const e = o.epaisseur || 1, vx = o.x2 - o.x1, vy = o.y2 - o.y1, L2 = vx * vx + vy * vy;
      const sdf = (px, py) => { const t = L2 ? clamp(((px - o.x1) * vx + (py - o.y1) * vy) / L2, 0, 1) : 0; return Math.sqrt((px - o.x1 - vx * t) ** 2 + (py - o.y1 - vy * t) ** 2) - e / 2; };
      forme(o, { remplissage: (m) => masqueSDF([Math.min(o.x1, o.x2) - e / 2, Math.min(o.y1, o.y2) - e / 2, Math.max(o.x1, o.x2) + e / 2, Math.max(o.y1, o.y2) + e / 2], sdf, null, m) });
    },
    // Forme fermee a partir de points. lisse:true => contour arrondi (spline), ideal pour collines, nuages, silhouettes.
    polygone: (o) => {
      if (!o.points || o.points.length < 3) throw new Error("polygone : au moins 3 points");
      const pts = rugosite(o.lisse ? spline(o.points, true, o.tension) : o.points.map((p) => [p[0], p[1]]), o, [w, h]);
      forme(o, geomSubs([{ pts, ferme: true }], o.regle, true));
    },
    // Ligne epaisse passant par des points (ouverte par defaut). lisse (defaut true) => courbe souple. couleur + epaisseur.
    courbe: (o) => {
      if (!o.points || o.points.length < 2) throw new Error("courbe : au moins 2 points");
      const ferme = !!o.ferme, pts = o.lisse === false ? o.points.map((p) => [p[0], p[1]]) : spline(o.points, ferme, o.tension), e = o.epaisseur || 2;
      forme(o, { remplissage: (m) => masqueTrait([{ pts, ferme }], e, m) });
    },
    // Chemin libre type SVG (absolu) : [["M",x,y],["L",x,y],["Q",cx,cy,x,y],["C",x1,y1,x2,y2,x,y],["Z"]]
    chemin: (o) => {
      const subs = cheminVersSubs(o.d);
      forme(o, geomSubs(subs.map((s) => { const f = s.ferme || !!o.ferme; return { pts: f ? rugosite(s.pts, o, [w, h]) : s.pts, ferme: f }; }), o.regle, true));
    },
    // Source de lumiere douce (halo, soleil, reflet) : melange "ecran" par defaut.
    lumiere: (o) => {
      const a = o.intensite === undefined ? 1 : o.intensite, c = parseCouleur(o.couleur || "#FFFFFF"), hx = (al) => "#" + [c[0], c[1], c[2]].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("") + Math.round(clamp(al, 0, 1) * 255).toString(16).padStart(2, "0");
      const stops = [[0, hx(a)], [0.25, hx(a * 0.56)], [0.5, hx(a * 0.25)], [0.75, hx(a * 0.06)], [1, hx(0)]];
      OPS.cercle({ cx: o.cx, cy: o.cy, r: o.rayon, remplissage: { type: "radial", cx: o.cx, cy: o.cy, r: o.rayon, stops }, melange: o.melange || "ecran", opacite: o.opacite });
    },
    flou: (o) => {
      const x0 = Math.max(0, Math.floor(o.x || 0)), y0 = Math.max(0, Math.floor(o.y || 0)), W = Math.min(w - x0, Math.round(o.largeur || w)), H = Math.min(h - y0, Math.round(o.hauteur || h));
      if (W < 1 || H < 1) return;
      const sub = new Float32Array(W * H * 4);
      for (let y = 0; y < H; y++) sub.set(buf.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + W) * 4), y * W * 4);
      flouGauss(sub, W, H, 4, o.rayon || 2);
      for (let y = 0; y < H; y++) buf.set(sub.subarray(y * W * 4, (y + 1) * W * 4), ((y0 + y) * w + x0) * 4);
    },
    // Grain de pellicule : force ~0.03 a 0.1. couleur:true => grain colore.
    grain: (o) => {
      // taille : 1 = grain fin ; 1.5 a 3 = grain plus gros. adaptatif (defaut) : grain plus visible dans les tons moyens, discret dans les noirs/blancs.
      const R = rng(o.graine || 1), f = o.force === undefined ? 0.05 : o.force, T = Math.max(1, o.taille || 1), adapt = o.adaptatif !== false;
      const gw = Math.ceil(w / T) + 2, gh = Math.ceil(h / T) + 2, reseau = new Float32Array(gw * gh * 3), gain = T > 1 ? 1.7 : 1;
      for (let i = 0; i < reseau.length; i++) reseau[i] = R() - 0.5;
      const val = (x, y, c) => {
        const fx = x / T, fy = y / T, ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, v = fy - iy, k = (iy * gw + ix) * 3 + c;
        return lerp(lerp(reseau[k], reseau[k + 3], u), lerp(reseau[k + gw * 3], reseau[k + gw * 3 + 3], u), v);
      };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, a = buf[i * 4 + 3];
        if (a <= 0) continue;
        const l = (0.299 * buf[i * 4] + 0.587 * buf[i * 4 + 1] + 0.114 * buf[i * 4 + 2]) / a, g = f * 2 * a * gain * (adapt ? 0.35 + 2.6 * l * (1 - l) : 1);
        const n1 = val(x, y, 0) * g, n2 = o.couleur ? val(x, y, 1) * g : n1, n3 = o.couleur ? val(x, y, 2) * g : n1;
        buf[i * 4] += n1; buf[i * 4 + 1] += n2; buf[i * 4 + 2] += n3;
      }
    },
    // Assombrit les bords. force 0..1, rayon 0..1 (ou le noircissement commence).
    vignette: (o) => {
      const f = o.force === undefined ? 0.5 : o.force, r0 = o.rayon === undefined ? 0.5 : o.rayon;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const d = Math.sqrt(((x + 0.5 - w / 2) / (w / 2)) ** 2 + ((y + 0.5 - h / 2) / (h / 2)) ** 2) / Math.SQRT2, m = 1 - f * smoothstep(r0, 1, d), i = (y * w + x) * 4;
        buf[i] *= m; buf[i + 1] *= m; buf[i + 2] *= m;
      }
    },
    // Etalonnage : luminosite (-1..1), contraste (1 = normal), saturation (1 = normal), chaleur (-1 froid .. 1 chaud).
    tonalite: (o) => {
      const lum = o.luminosite || 0, ctr = o.contraste === undefined ? 1 : o.contraste, sat = o.saturation === undefined ? 1 : o.saturation, ch = o.chaleur || 0;
      const tin = (c) => { if (!c) return null; const q = parseCouleur(c); return [q[0] / 255, q[1] / 255, q[2] / 255]; };
      const tS = tin(o.teinte_ombres), tH = tin(o.teinte_lumieres), fT = o.force_teinte === undefined ? 0.25 : o.force_teinte;
      for (let i = 0; i < w * h; i++) {
        const a = buf[i * 4 + 3];
        if (a <= 0) continue;
        let r = buf[i * 4] / a, g = buf[i * 4 + 1] / a, b = buf[i * 4 + 2] / a;
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
        r = (r - 0.5) * ctr + 0.5 + lum + ch * 0.1; g = (g - 0.5) * ctr + 0.5 + lum; b = (b - 0.5) * ctr + 0.5 + lum - ch * 0.1;
        if (tS || tH) { // teintes : colore les ombres et/ou les hautes lumieres (ex: ombres bleu-vert, lumieres chaudes)
          const l2 = 0.299 * r + 0.587 * g + 0.114 * b;
          if (tS) { const k = (1 - smoothstep(0.15, 0.55, l2)) * fT; r = lerp(r, tS[0], k); g = lerp(g, tS[1], k); b = lerp(b, tS[2], k); }
          if (tH) { const k = smoothstep(0.45, 0.9, l2) * fT; r = lerp(r, tH[0], k); g = lerp(g, tH[1], k); b = lerp(b, tH[2], k); }
        }
        buf[i * 4] = clamp(r, 0, 1) * a; buf[i * 4 + 1] = clamp(g, 0, 1) * a; buf[i * 4 + 2] = clamp(b, 0, 1) * a;
      }
    },
  };

  // Reflet sur l'eau : miroir de ce qui est au-dessus de la ligne d'eau y, avec ondulations et fondu en profondeur.
  // A placer APRES le ciel/les objets du dessus et AVANT les objets de premier plan qui passent devant l'eau.
  OPS.reflet = (o) => {
    const axe = Math.round(o.y), x0 = Math.max(0, Math.round(o.x || 0)), x1 = Math.min(w, x0 + Math.round(o.largeur || w - x0)), H = Math.min(Math.round(o.hauteur || h - axe), h - axe);
    if (!(H > 0) || axe < 1 || axe >= h) throw new Error("reflet : 'y' (ligne d'eau) doit etre dans la toile avec de la place en dessous");
    const snap = new Float32Array(buf), opac = o.opacite === undefined ? 0.5 : o.opacite, amp = o.ondulation === undefined ? 4 : o.ondulation, lon = o.longueur || 16;
    const n = fabriqueBruit(o.graine || 1).bruit, fondu = o.fondu !== false;
    for (let y = axe; y < axe + H; y++) {
      const d = y - axe, ys = axe - 1 - d;
      if (ys < 0) break;
      const f = opac * (fondu ? 1 - d / H : 1), prof = Math.min(1, d / 40);
      for (let x = x0; x < x1; x++) {
        const xs = Math.round(x + (n(x / 70, y / lon) * 2 - 1) * amp * prof);
        if (xs < 0 || xs >= w) continue;
        const si = (ys * w + xs) * 4, di = (y * w + x) * 4, sa = snap[si + 3] * f;
        buf[di] = snap[si] * f + buf[di] * (1 - sa); buf[di + 1] = snap[si + 1] * f + buf[di + 1] * (1 - sa); buf[di + 2] = snap[si + 2] * f + buf[di + 2] * (1 - sa);
        buf[di + 3] = sa + buf[di + 3] * (1 - sa);
      }
    }
    if (o.flou) OPS.flou({ rayon: o.flou, x: x0, y: axe, largeur: x1 - x0, hauteur: H });
  };
  // Halo (bloom) : les zones tres claires (soleil, lampes) "bavent" de la lumiere autour d'elles.
  OPS.halo = (o) => {
    const seuil = o.seuil === undefined ? 0.75 : o.seuil, I = o.intensite === undefined ? 0.6 : o.intensite, tmp = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      const a = buf[i * 4 + 3];
      if (a <= 0) continue;
      const r = buf[i * 4] / a, g = buf[i * 4 + 1] / a, b = buf[i * 4 + 2] / a, k = smoothstep(seuil - 0.1, seuil + 0.1, 0.299 * r + 0.587 * g + 0.114 * b) * a;
      tmp[i * 3] = r * k; tmp[i * 3 + 1] = g * k; tmp[i * 3 + 2] = b * k;
    }
    flouGauss(tmp, w, h, 3, o.rayon || 25);
    for (let i = 0; i < w * h; i++) {
      const a = buf[i * 4 + 3];
      if (a <= 0) continue;
      for (let c = 0; c < 3; c++) buf[i * 4 + c] += clamp(tmp[i * 3 + c] * I, 0, 1) * (a - buf[i * 4 + c]);
    }
  };
  // Profondeur de champ : net autour de la ligne y_net, de plus en plus flou en s'eloignant (effet photo / maquette).
  OPS.profondeur = (o) => {
    const yn = o.y_net === undefined ? h / 2 : o.y_net, plage = o.plage === undefined ? h * 0.15 : o.plage, smax = o.flou_max === undefined ? 6 : o.flou_max;
    const b1 = new Float32Array(buf), b2 = new Float32Array(buf), dmax = Math.max(yn, h - yn) - plage || 1;
    flouGauss(b1, w, h, 4, smax / 2); flouGauss(b2, w, h, 4, smax);
    for (let y = 0; y < h; y++) {
      const t = clamp((Math.abs(y + 0.5 - yn) - plage) / dmax, 0, 1);
      if (t <= 0) continue;
      for (let i = y * w * 4; i < (y + 1) * w * 4; i++) buf[i] = t < 0.5 ? lerp(buf[i], b1[i], t * 2) : lerp(b1[i], b2[i], (t - 0.5) * 2);
    }
  };

  const etapes = (scene.etapes || []).slice();
  const fond = scene.fond === undefined ? "#FFFFFF" : scene.fond;
  if (fond !== "transparent") etapes.unshift({ op: "rect", x: 0, y: 0, largeur: w, hauteur: h, remplissage: fond });
  const decalage = etapes.length - (scene.etapes || []).length;
  etapes.forEach((e, i) => {
    const f = OPS[e.op];
    const n = i - decalage + 1;
    if (!f) throw new Error("etape " + n + " : operation inconnue '" + e.op + "' (voir: node main.js aide real)");
    try { f(e); } catch (err) { throw new Error((i < decalage ? "fond" : "etape " + n + " (" + e.op + ")") + " : " + err.message); }
  });

  // Conversion en 8 bits (avec un leger bruit pour eviter les bandes dans les degrades)
  const rgba = new Uint8Array(w * h * 4), R = rng(4242);
  for (let i = 0; i < w * h; i++) {
    const a = buf[i * 4 + 3];
    if (a <= 0) continue;
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(clamp((buf[i * 4 + c] / a) * 255 + (R() - 0.5), 0, 255));
    rgba[i * 4 + 3] = Math.round(clamp(a, 0, 1) * 255);
  }
  return { rgba, w, h, zoom: 1, nbEtapes: (scene.etapes || []).length };
}

const AIDE = `PIXEL REEL (mode "real") - rendu realiste haute resolution : formes lissees, degrades, ombres, flou, lumiere, textures.
Scene : {"mode":"real","nom":"...","largeur":1024,"hauteur":768,"fond":"#87CEEB" | {degrade} | "transparent",
         "etapes":[ {...}, ... ],   (dans l'ordre : la derniere est au-dessus)
         "sortie":{"fichier":"nom","zoom":1}}
Couleurs : "#RRGGBB" ou "#RRGGBBAA" (transparence). Origine (0,0) en haut a gauche. Tailles : 1 a 3000 px.
REMPLISSAGE ("couleur" ou "remplissage") :
  "#RRGGBB"
  {"type":"lineaire","x1":0,"y1":0,"x2":0,"y2":600,"stops":[[0,"#1e3c72"],[1,"#87ceeb"]]}
  {"type":"radial","cx":300,"cy":300,"r":120,"fx":260,"fy":260,"stops":[[0,"#fff"],[1,"#c00"]]}   (fx,fy = point de brillance -> effet de volume/sphere)
  {"type":"bruit","echelle":80,"octaves":4,"graine":1,"couleur1":"#ffffff00","couleur2":"#ffffff","seuil":0.55,"douceur":0.15}   (nuages, marbre, roche, terrain)
OPTIONS COMMUNES a toutes les formes :
  "opacite":0..1  "melange":"normal|multiplier|ecran|addition|superposition|eclaircir|assombrir"  "flou":rayon_px
  "ombre":{"dx":6,"dy":8,"flou":10,"couleur":"#000000","opacite":0.4}
  "contour":{"couleur":"#000","epaisseur":2}   "texture":{"echelle":6,"force":0.2,"graine":1} (grain de matiere sur le remplissage)
  "relief":{"bord":12,"intensite":0.5,"angle":-135,"bruit":{"echelle":30,"hauteur":1.5,"graine":1}}   (VOLUME : eclairage directionnel = bord arrondi + bosses de pierre ; angle = d'ou vient la lumiere ; "bruit" optionnel)
  "rugosite":{"amplitude":6,"pas":12,"graine":1}   (polygone/chemin : contour irregulier de roche/montagne ; les points poses au bord de la toile ne bougent pas)
FORMES :
  rect      {x,y,largeur,hauteur,rayon?,angle?}      cercle {cx,cy,r}       ellipse {cx,cy,rx,ry,angle?}
  ligne     {x1,y1,x2,y2,epaisseur,couleur}
  polygone  {points:[[x,y],...],lisse?:true}          (forme fermee ; lisse = contours arrondis : collines, nuages, silhouettes)
  courbe    {points:[[x,y],...],epaisseur,couleur,ferme?:false,lisse?:true}   (trait souple : branches, rivieres, horizon)
  chemin    {d:[["M",x,y],["L",x,y],["Q",cx,cy,x,y],["C",x1,y1,x2,y2,x,y],["Z"]]}   (type SVG, absolu)
EFFETS :
  lumiere   {cx,cy,rayon,couleur,intensite?:1}        (halo / soleil / reflet, melange "ecran")
  flou      {rayon,x?,y?,largeur?,hauteur?}           (toute la toile ou une zone : profondeur de champ, brume)
  reflet    {y,hauteur?,opacite?:0.5,ondulation?:4,longueur?:16,flou?,x?,largeur?,fondu?:true}   (REFLET SUR L'EAU : miroir de tout ce qui est au-dessus de la ligne d'eau y ;
            a placer apres le ciel/les montagnes/le soleil et AVANT les objets de premier plan)
  halo      {seuil?:0.75,rayon?:25,intensite?:0.6}    (BLOOM : soleil, lampes et zones tres claires rayonnent)
  profondeur {y_net?,plage?,flou_max?:6}              (PROFONDEUR DE CHAMP : net autour de y_net, de plus en plus flou ailleurs ; effet photo)
  grain     {force?:0.05,taille?:1,couleur?:false,graine?:1}   (grain de pellicule ; taille 1.3 a 2 = grain plus doux ; plus discret dans les noirs/blancs)
  vignette  {force?:0.5,rayon?:0.5}
  tonalite  {luminosite?:0,contraste?:1,saturation?:1,chaleur?:0,teinte_ombres?:"#hex",teinte_lumieres?:"#hex",force_teinte?:0.25}   (etalonnage final ; ex: ombres "#1d3b4a", lumieres "#ffcf9c")
Bruit etire : "echelle_x":160,"echelle_y":5 dans un remplissage "bruit" donne des vaguelettes d'eau, des veines de bois, des nuages allonges.
Pierre/roche : polygone + "rugosite" + "relief" (avec "bruit") ; garde relief doux (intensite 0.2) pour les montagnes lointaines, plus marque (0.5) au premier plan.
Nuages/brume : mets un remplissage "bruit" sur un grand ellipse/polygone avec "flou":20..40 (sinon les bords de la forme restent durs).
Conseils realisme : ciel en degrade, plans successifs (loin = plus clair/bleute, flou leger), ombres douces sous les objets,
volumes avec degrade radial decale (fx,fy), lumiere + vignette + grain en dernier.`;

module.exports = { MODE: "real", rendre, aide: AIDE };
