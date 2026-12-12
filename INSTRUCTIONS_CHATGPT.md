# Pixel Tools - dessiner sans génération d'image (pour ChatGPT)

Dossier : `C:\Users\glito\Desktop\pixels`  |  Tout se lance depuis ce dossier : `node main.js ...`

## Principe
Tu ne génères pas d'image. Tu décris l'image dans une **scène JSON** (formes, couleurs, dégradés, effets), l'outil la calcule et écrit un **PNG** dans `img\`.
Tu calcules toi-même la composition (positions, tailles, couleurs). L'outil fait le rendu propre (lissage des bords, dégradés, ombres, flou, relief...).

## Appel (un seul point d'entrée : main.js)
1. Écris la scène dans un fichier avec `write_file` (conseillé, évite les problèmes de guillemets PowerShell), par ex. `data\monimage.json`.
2. Lance : `node main.js data\monimage.json`
3. Lis la réponse : chemin du PNG, taille, durée. En cas d'erreur, le message dit quelle étape est fautive.
4. Ouvre le PNG avec `read_file` pour le voir, puis corrige la scène et relance.
- Aide intégrée : `node main.js aide` | `node main.js aide art` | `node main.js aide real` (liste complète des opérations).
- Chaque rendu sauvegarde aussi la scène dans `data\<nom>.scene.json` : tu peux la modifier et la rejouer (`node main.js data\<nom>.scene.json`).
- Utilise un `"nom"` différent pour chaque nouvelle image : le PNG `img\<nom>.png` est écrasé si le nom existe déjà.

## Les deux modes (champ "mode")
- `"art"` = PIXEL ART : petite toile (16 à 256), pixels nets, palette limitée. Sprites écrits en texte, trames (dithering), symétrie, contours, seau de peinture. Le PNG est agrandi automatiquement (~512 px).
- `"real"` = PIXEL RÉEL : rendu réaliste/stylisé en haute résolution (jusqu'à 3000 px) : bords lissés, dégradés, ombres, flou, lumières, textures, relief, reflets, grain, étalonnage.
- Si "mode" est absent, `index.js` le devine (opérations utilisées, sinon taille de la toile). Mieux vaut l'écrire.
- `"pixels"` = ancien outil bas niveau (`pixel_canvas.js`, pose de pixels bruts, toiles nommées) : `{"mode":"pixels","etapes":[{"cmd":"new_canvas","args":[64,64,"#FFFFFF","nom"]},...]}`.

## Forme d'une scène
```json
{"mode":"real","nom":"paysage","largeur":1024,"hauteur":640,
 "fond":{"type":"lineaire","x1":0,"y1":0,"x2":0,"y2":640,"stops":[[0,"#1e3c72"],[1,"#f6d365"]]},
 "etapes":[ {"op":"cercle","cx":300,"cy":200,"r":50,"couleur":"#fff4d6"}, {"op":"vignette","force":0.4} ],
 "sortie":{"zoom":1}}
```
Les étapes sont exécutées dans l'ordre : la dernière est dessinée au-dessus. Origine (0,0) en haut à gauche, y vers le bas. Couleurs `#RRGGBB` ou `#RRGGBBAA`.

## Mode art : essentiel
Opérations : pixel, pixels, ligne, rect, cercle, ellipse, polygone, remplir, trame, sprite, symetrie, contour, copier (détails : `node main.js aide art`).
- `palette` : `{"a":"#000000"}` puis `"couleur":"a"`. Garde 8 à 16 couleurs.
- `sprite` : dessine avec du texte, `.` = vide : `{"op":"sprite","x":10,"y":10,"lignes":["..nn..",".nbbn."],"legende":{"n":"#000","b":"#39f"}}`
- `trame` : dégradé en damier entre 2 couleurs (ciel, ombres). `symetrie` : dessine une moitié, copie l'autre. `contour` : trait de 1 px autour des formes (utilise `autour_de` pour cibler certaines couleurs, sinon la trame est cernée aussi).
- Astuce : fond uni + gros aplats d'abord, détails ensuite, `contour` en dernier.

## Mode réel : les bases
Formes : rect (rayon, angle), cercle, ellipse (angle), ligne, polygone (`lisse:true` = contour arrondi), courbe (trait souple), chemin (type SVG M L Q C Z).
Options de toute forme : `couleur` ou `remplissage`, `contour`, `opacite`, `melange`, `flou`, `ombre`, `texture`, `relief`, `rugosite`.
Remplissages : couleur unie, `lineaire`, `radial` (avec `fx`,`fy` = point de brillance, donne du volume), `bruit` (nuages, roche, marbre ; `echelle_x`/`echelle_y` pour l'étirer).
Effets : `lumiere`, `halo`, `flou`, `profondeur`, `reflet`, `grain`, `vignette`, `tonalite`.

## Mode réel : le POLISH (ce qui fait la différence)
Une scène faite uniquement de formes à plat paraît "vectorielle". Ajoute :
- **Volume** : `"relief":{"bord":12,"intensite":0.5,"angle":-135,"bruit":{"echelle":30,"hauteur":1.5}}` sur rochers, montagnes, troncs, bâtiments. `angle` = d'où vient la lumière : mets le même sur toute la scène, du côté du soleil. Montagnes lointaines : `intensite` 0.2 ; premier plan : 0.5.
- **Contours naturels** : `"rugosite":{"amplitude":6,"pas":12}` sur `polygone`/`chemin` pour les rochers, falaises, montagnes (au lieu de segments droits). Les points posés sur le bord de la toile restent fixes : fais déborder tes polygones de la toile si tu veux des bords propres.
- **Eau** : `reflet` à la ligne d'eau (après ciel, montagnes et soleil, avant les objets de premier plan), plus une bande avec remplissage `bruit` étiré (`"echelle_x":160,"echelle_y":5`) en `melange:"ecran"` pour les reflets de lumière.
- **Lumière** : `lumiere` pour le halo de grande taille, puis `halo` (bloom) vers la fin pour que le soleil et les lampes rayonnent.
- **Profondeur** : plans successifs de plus en plus clairs et bleutés quand ils s'éloignent, puis `profondeur` (net autour du sujet, flou ailleurs) en fin de scène.
- **Finition** : `tonalite` avec `teinte_ombres` (ex. `#1d3b4a`) et `teinte_lumieres` (ex. `#ffcf9c`), puis `vignette` (0.3 à 0.5), puis `grain` (force 0.03 à 0.05, `taille` 1.3).
Ordre conseillé : fond/ciel -> nuages -> soleil -> plans lointains -> eau + reflet -> plans proches avec relief -> sujet -> `lumiere` -> `halo` -> `profondeur` -> `tonalite` -> `vignette` -> `grain`.
Limites : c'est un rendu à base de formes, pas de la photo. Vise des scènes stylisées/semi-réalistes (paysages, objets, ciels, ambiances) ; les visages très détaillés ne sont pas réalistes.

## Organisation du dossier
- `main.js` : l'entrée (c'est lui que tu appelles). `index.js` : le pont qui choisit art ou réel.
- `core\pixelrt.js` : moteur pixel art. `core\pixelrl.js` : moteur réel. `core\commun.js` : outils partagés (PNG, couleurs, bruit).
- `img\` : images produites. `data\` : scènes sauvegardées. `pixel_canvas.js` : ancien outil (mode "pixels").
