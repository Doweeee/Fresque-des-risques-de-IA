#!/usr/bin/env node
// Validation de site/data/cartes.json et site/data/gabarit.json (B2.2 / B4.1).
//
// Les regles sont dans serveur/src/jeu.js, partagees avec la fonction d'envoi
// de l'outil d'edition : la CI et le serveur jugent un jeu de la meme facon.
// Ce script y ajoute ce que seul le depot peut verifier : l'existence des
// originaux des illustrations.
//
// LE NOMBRE DE CARTES N'EST PAS FIXE (10 a 100) : les numeros se suivent de 0 a
// N-1, la carte 0 est l'introduction, chaque carte a un identifiant fixe et
// unique, les 5 lots sont non vides. Sort en code 1 si invalide.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const J = require("../serveur/src/jeu.js");
const racine = join(dirname(fileURLToPath(import.meta.url)), "..");

let data, gabarit;
try {
  data = JSON.parse(readFileSync(join(racine, "site", "data", "cartes.json"), "utf8"));
  gabarit = JSON.parse(readFileSync(join(racine, "site", "data", "gabarit.json"), "utf8"));
} catch (e) {
  console.error("❌ JSON illisible :", e.message);
  process.exit(1);
}

const erreurs = J.valider(data).concat(J.validerGabarit(gabarit).map((e) => "gabarit.json : " + e));
for (const c of data.cartes || []) {
  const src = c.illustration && c.illustration.source;
  if (src && !existsSync(join(racine, "contenus", "illustrations", src))) {
    erreurs.push(`Carte ${c.n} : original introuvable : contenus/illustrations/${src}`);
  }
}

if (erreurs.length) {
  console.error("❌ cartes.json invalide :");
  for (const e of erreurs) console.error("  - " + e);
  process.exit(1);
}
const N = data.cartes.length;
console.log(`✅ cartes.json valide : ${N} cartes, numeros 0..${N - 1} uniques, identifiants uniques, une carte intro, 5 lots.`);
