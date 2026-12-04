/* LES TEXTES ECRITS A LA MAIN QUI PARLENT DES CARTES : ou ils sont, comment
   les lire, comment les recrire. Partage par le test qui les confronte a
   cartes.json (serveur/tests/textes-cartes.test.mjs) et par le script qui les
   remet a jour (scripts/maj-textes-cartes.mjs) : les deux lisent les memes
   phrases de la meme facon. Module pur. */
"use strict";

/* Chaque endroit qui annonce le contenu des lots. Le motif capture le numero
   du lot puis la liste des cartes (« Cartes 14 a 27 et 30 »). */
var DESCRIPTIONS_DE_LOTS = [
  { fichier: "site/animateurs/minuteur/minuteur.js", langue: "fr", motif: /lot: (\d),\s*quoi: '((?:Cartes) [^.]*)\./g },
  { fichier: "site/animateurs/antiseche/index.html", langue: "fr", motif: /data-lot="(\d)">[\s\S]*?<td>(Cartes [^.<]*)/g },
  { fichier: "site/guide/index.html", langue: "fr", motif: /Lot (\d) ·[^<]*<span class="cartes">(cartes [^<]*)</g },
  { fichier: "site/en/guide/index.html", langue: "en", motif: /Set (\d) ·[^<]*<span class="cartes">(cards [^<]*)</g }
];

/* « cartes 14 a 27 et 30 » -> [14..27, 30] */
function numeros(texte) {
  var t = String(texte).replace(/^\s*(cartes|cards)\s+/i, "");
  var out = [];
  t.split(/\s*(?:,|\bet\b|\band\b)\s*/).forEach(function (morceau) {
    var m = /^(\d+)\s*(?:à|to|-|–)\s*(\d+)$/.exec(morceau.trim());
    if (m) { for (var i = +m[1]; i <= +m[2]; i++) out.push(i); return; }
    var s = /^(\d+)$/.exec(morceau.trim());
    if (s) out.push(+s[1]);
  });
  return out.sort(function (a, b) { return a - b; });
}

/* [14..27, 30] -> « cartes 14 à 27 et 30 ». Trois numeros qui se suivent ou
   plus font une plage ; moins, on les cite. Le premier mot garde sa casse. */
function ecrire(liste, langue, premierMot) {
  var n = liste.slice().sort(function (a, b) { return a - b; });
  var morceaux = [];
  for (var i = 0; i < n.length;) {
    var j = i;
    while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
    if (j - i >= 2) morceaux.push(n[i] + (langue === "en" ? " to " : " à ") + n[j]);
    else for (var k = i; k <= j; k++) morceaux.push(String(n[k]));
    i = j + 1;
  }
  var et = langue === "en" ? " and " : " et ";
  var corps = morceaux.length > 1 ? morceaux.slice(0, -1).join(", ") + et + morceaux[morceaux.length - 1] : (morceaux[0] || "");
  return premierMot + " " + corps;
}

/* LES COULEURS DES LOTS POUR LE RESTE DU SITE (Fresque en ligne, fresque de
   reference, antiseche) : site/assets/css/lots.css, tire de gabarit.json. Une
   seule source : changer une couleur dans l'outil d'edition change aussi le
   liseré des cartes sur le tableau. La couleur retenue est l'« accent » du
   lot, celle de la pastille du numero sur la carte. */
var CHEMIN_CSS_LOTS = "site/assets/css/lots.css";
function cssLots(gabarit) {
  var lignes = Object.keys(gabarit.lots).sort().map(function (k) {
    return "  --lot-" + k + ": " + gabarit.lots[k].accent + ";";
  });
  return "/* ECRIT PAR scripts/maj-textes-cartes.mjs depuis site/data/gabarit.json\n"
    + "   (couleur « accent » de chaque lot). Ne pas modifier a la main : changer\n"
    + "   gabarit.json, ou les couleurs dans l'outil d'edition (/edition/). */\n"
    + ":root {\n" + lignes.join("\n") + "\n}\n";
}

module.exports = { DESCRIPTIONS_DE_LOTS: DESCRIPTIONS_DE_LOTS, numeros: numeros, ecrire: ecrire,
  CHEMIN_CSS_LOTS: CHEMIN_CSS_LOTS, cssLots: cssLots };
