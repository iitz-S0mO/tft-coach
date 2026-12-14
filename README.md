# Coach TFT

Assistant pour Teamfight Tactics : entre ton plateau, ton banc, ta boutique, tes objets, ton niveau et ton or, et l'appli classe les compos méta du set en cours (Set 19, patch 19.1) en expliquant pourquoi : unités déjà possédées, achats conseillés dans la boutique, objets à fabriquer et sur qui, reroll ou fast 8.

Site statique (`index.html`, `app.js`, `data.js`). Les données (champions, traits, compos) sont dans `data.js` et sont à mettre à jour à chaque patch.

## Lecture en direct

Le bouton « Lire mon écran en direct » capture la fenêtre de TFT (capture d'écran du navigateur), lit les noms des 5 champions de la boutique, l'or et le niveau par reconnaissance de texte ([Tesseract.js](https://github.com/naptha/tesseract.js), licence Apache 2.0, fichiers dans `vendor/`), et dessine un HUD : cadre orange pointillé = zone lue, jaune = compris, orange plein = pas sûr, rouge = pas compris. « Régler les zones » permet de déplacer les cadres si ton écran n'est pas en 16:9. Seule l'image de l'écran est lue : rien n'est injecté dans le jeu.
