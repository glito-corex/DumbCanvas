// index.js - LE PONT : lit la demande de l'IA (une "scene" JSON), decide si c'est du PIXEL ART ou du REEL,
// appelle le bon moteur (core/pixelrt.js ou core/pixelrl.js), ecrit le PNG dans img/ et garde la scene dans data/.
"use strict";
const fs = require("fs");
const path = require("path");
const pixelrt = require("./core/pixelrt");
const pixelrl = require("./core/pixelrl");
const { ecrirePNG } = require("./core/commun");

const DOSSIER_IMG = path.join(__dirname, "img");
const DOSSIER_DATA = path.join(__dirname, "data");

const MODES_ART = ["art", "pixelart", "pixel_art", "pixel-art", "pixelrt", "rt"];
const MODES_REEL = ["real", "reel", "réel", "realiste", "réaliste", "pixelrl", "rl", "photo"];
const MODES_BRUT = ["pixels", "brut", "raw"];
const OPS_ART = ["pixel", "pixels", "sprite", "trame", "symetrie", "contour", "remplir", "copier"];
const OPS_REEL = ["courbe", "chemin", "lumiere", "flou", "grain", "vignette", "tonalite", "reflet", "halo", "profondeur"];
const OPTIONS_REEL = ["ombre", "remplissage", "opacite", "melange", "flou", "texture", "lisse", "angle", "rayon", "tension", "relief", "rugosite"];

// Decide du mode : explicite ("mode"), sinon deduit des operations utilisees, sinon de la taille de la toile.
function detecterMode(scene) {
  if (scene.mode !== undefined) {
    const m = String(scene.mode).toLowerCase().trim();
    if (MODES_ART.includes(m)) return { mode: "art", raison: "mode demande : art" };
    if (MODES_REEL.includes(m)) return { mode: "real", raison: "mode demande : real" };
    if (MODES_BRUT.includes(m)) return { mode: "pixels", raison: "mode demande : pixels bruts" };
    throw new Error("mode inconnu '" + scene.mode + "' (utilise \"art\", \"real\" ou \"pixels\")");
  }
  const etapes = Array.isArray(scene.etapes) ? scene.etapes.filter((e) => e && typeof e === "object") : [];
  const aArt = etapes.some((e) => OPS_ART.includes(e.op));
  const aReel = etapes.some((e) => OPS_REEL.includes(e.op) || OPTIONS_REEL.some((k) => e[k] !== undefined));
  if (aArt && aReel) throw new Error("scene ambigue : melange d'operations pixel art et reel. Ajoute \"mode\":\"art\" ou \"mode\":\"real\"");
  if (aArt) return { mode: "art", raison: "deduit des operations (pixel art)" };
  if (aReel) return { mode: "real", raison: "deduit des operations (rendu reel)" };
  const w = scene.largeur || 0, h = scene.hauteur || 0;
  if (w && h) return w <= 128 && h <= 128 ? { mode: "art", raison: "deduit de la petite taille (" + w + "x" + h + ")" } : { mode: "real", raison: "deduit de la grande taille (" + w + "x" + h + ")" };
  throw new Error("impossible de deviner le mode : ajoute \"mode\":\"art\" ou \"mode\":\"real\" dans la scene");
}

const nettoyerNom = (n) => String(n || "image").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "image";

// Rend une scene. Renvoie un objet avec le chemin du PNG et les infos utiles.
function rendreScene(scene, options = {}) {
  if (!scene || typeof scene !== "object" || Array.isArray(scene)) throw new Error("scene invalide : un objet JSON est attendu");
  const { mode, raison } = detecterMode(scene);
  if (mode === "pixels") {
    const texte = require("./pixel_canvas.js").run(scene.etapes || []);
    return { mode, raison, texte };
  }
  const moteur = mode === "art" ? pixelrt : pixelrl;
  const t0 = Date.now();
  const res = moteur.rendre(scene);
  const nom = nettoyerNom(scene.nom);
  const sortie = scene.sortie || {};
  const zoom = sortie.zoom !== undefined ? sortie.zoom : res.zoom;
  const fichier = ecrirePNG(sortie.fichier || nom, res.w, res.h, res.rgba, zoom, DOSSIER_IMG);
  let sceneSauvee = null;
  if (options.sauverScene !== false) {
    fs.mkdirSync(DOSSIER_DATA, { recursive: true });
    sceneSauvee = path.join(DOSSIER_DATA, nom + ".scene.json");
    fs.writeFileSync(sceneSauvee, JSON.stringify(scene, null, 1));
  }
  return { mode, raison, fichier, largeur: res.w * Math.max(1, zoom | 0), hauteur: res.h * Math.max(1, zoom | 0), zoom: Math.max(1, zoom | 0), etapes: res.nbEtapes, ms: Date.now() - t0, scene: sceneSauvee };
}

const APERCU = `PIXEL TOOLS - l'IA decrit une image (une "scene" JSON), l'outil la dessine et ecrit un PNG. Aucune generation d'image : tout est calcule.

Appel :   node main.js scene.json            (scene ecrite dans un fichier avec write_file : conseille)
          node main.js --json '<json>'       (petite scene)
          node main.js aide art | aide real | aide pixels

Deux modes (champ "mode" de la scene) :
  "art"  : PIXEL ART. Petite toile (16 a 256), pixels nets, palette. Sprites en texte, trames, symetrie, contours.
  "real" : PIXEL REEL. Image realiste/haute resolution (jusqu'a 3000 px) : formes lissees, degrades, ombres, flou, lumiere, textures, grain.
  "pixels" : (ancien outil) pose de pixels bruts. Voir pixel_canvas.js.
Si "mode" est absent, le pont le devine (operations utilisees, puis taille de la toile).

Le PNG est ecrit dans img\\<nom>.png et la scene est gardee dans data\\<nom>.scene.json (modifiable puis rejouable : node main.js data\\<nom>.scene.json).
Utilise un "nom" different a chaque nouvelle image pour ne pas ecraser les precedentes.

Mini-exemples :
  {"mode":"art","nom":"test","largeur":16,"hauteur":16,"fond":"#87CEEB","etapes":[{"op":"cercle","cx":8,"cy":8,"r":4,"couleur":"#FFD700"}]}
  {"mode":"real","nom":"test2","largeur":600,"hauteur":400,"fond":{"type":"lineaire","x1":0,"y1":0,"x2":0,"y2":400,"stops":[[0,"#1e3c72"],[1,"#f6d365"]]},"etapes":[{"op":"cercle","cx":300,"cy":220,"r":70,"remplissage":{"type":"radial","cx":300,"cy":220,"r":70,"fx":275,"fy":195,"stops":[[0,"#fff"],[1,"#c0392b"]]},"ombre":{"dx":10,"dy":14,"flou":14}}]}`;

function aide(mode) {
  const m = String(mode || "").toLowerCase();
  if (MODES_ART.includes(m)) return pixelrt.aide;
  if (MODES_REEL.includes(m)) return pixelrl.aide;
  if (MODES_BRUT.includes(m)) return "MODE PIXELS BRUTS : scene {\"mode\":\"pixels\",\"etapes\":[{\"cmd\":\"new_canvas\",\"args\":[64,64,\"#FFFFFF\",\"nom\"]},{\"cmd\":\"design_fast\",\"args\":[[...]]},{\"cmd\":\"save_image\",\"args\":[\"nom\",4]}]}  (voir INSTRUCTIONS_CHATGPT.md)";
  return APERCU;
}

module.exports = { rendreScene, detecterMode, aide };
