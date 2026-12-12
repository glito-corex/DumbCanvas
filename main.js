// main.js - L'ENTREE : c'est ce fichier que l'IA appelle.
//   node main.js scene.json        -> rend la scene et ecrit le PNG dans img\
//   node main.js --json '<json>'   -> idem avec la scene directement en argument
//   node main.js aide [art|real|pixels]
// Le travail est fait par index.js (le pont) qui choisit le moteur : core/pixelrt.js (art) ou core/pixelrl.js (reel).
"use strict";
const fs = require("fs");
const path = require("path");
const { rendreScene, aide } = require("./index.js");
const { lireJson } = require("./core/commun");

function trouverFichier(f) {
  for (const c of [path.resolve(f), path.join(__dirname, f), path.join(__dirname, "data", f), path.join(__dirname, "data", f + ".scene.json")])
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  throw new Error("fichier de scene introuvable : " + f);
}

function main(argv) {
  const [a, b] = argv;
  if (!a || ["aide", "--aide", "help", "-h"].includes(a)) { console.log(aide(b)); return 0; }
  let scene;
  try {
    scene = a === "--json" || a === "json" ? JSON.parse(b) : lireJson(trouverFichier(a));
  } catch (e) {
    console.error("ERREUR : scene illisible (" + e.message + ")");
    if (a === "--json" || a === "json") console.error("Astuce : PowerShell retire les guillemets des arguments. Ecris plutot la scene dans un fichier (write_file) puis : node main.js scene.json");
    return 1;
  }
  try {
    const r = rendreScene(scene);
    if (r.mode === "pixels") { console.log(r.texte); return 0; }
    console.log("OK  mode=" + r.mode + "  (" + r.raison + ")");
    console.log("fichier : " + r.fichier);
    console.log("taille  : " + r.largeur + "x" + r.hauteur + " (zoom " + r.zoom + ")  |  " + r.etapes + " etapes  |  " + r.ms + " ms");
    if (r.scene) console.log("scene   : " + r.scene + "  (modifiable, rejouable avec node main.js)");
    return 0;
  } catch (e) {
    console.error("ERREUR : " + e.message);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
