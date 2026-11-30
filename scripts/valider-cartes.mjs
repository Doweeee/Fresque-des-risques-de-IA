#!/usr/bin/env node
// Validation de site/data/cartes.json (B2.2 / B4.1), sans dependance.
//
// LE NOMBRE DE CARTES N'EST PAS FIXE. Le jeu en compte 39 aujourd'hui (une
// carte d'introduction et 38 cartes jouables), mais une version du jeu peut en
// ajouter ou en retirer. On verifie donc la FORME du jeu, pas sa taille :
//   - les numeros se suivent sans trou, de 0 a N-1 (ce sont ceux imprimes) ;
//   - la carte 0, et elle seule, est la carte d'introduction ;
//   - chaque carte a un identifiant fixe (`id`), unique, distinct du numero ;
//   - les cartes jouables sont reparties dans les 5 lots, aucun lot vide.
// Sort en code 1 si invalide.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const I = require("../serveur/src/identites.js");

const racine = join(dirname(fileURLToPath(import.meta.url)), "..");
const chemin = join(racine, "site", "data", "cartes.json");

/* Bornes de bon sens : en dessous, ce n'est plus une fresque ; au-dela, les
   numeros a deux chiffres ne tiennent plus dans la pastille de la carte. */
const MIN_CARTES = 10, MAX_CARTES = 100;
const LOTS = [1, 2, 3, 4, 5];

const erreurs = [];
let data;
try {
  data = JSON.parse(readFileSync(chemin, "utf8"));
} catch (e) {
  console.error("❌ JSON illisible :", e.message);
  process.exit(1);
}

const cartes = Array.isArray(data.cartes) ? data.cartes : [];
const N = cartes.length;
if (N < MIN_CARTES || N > MAX_CARTES) {
  erreurs.push(`Nombre de cartes hors bornes (${MIN_CARTES} a ${MAX_CARTES}) : ${N}.`);
}

const vus = new Set();
const ids = new Map();
const parLot = new Map(LOTS.map((l) => [l, 0]));
let intros = 0;
for (const c of cartes) {
  const nom = `Carte ${c.n}`;
  if (!Number.isInteger(c.n) || c.n < 0 || c.n >= N) erreurs.push(`n invalide (attendu 0 a ${N - 1}) : ${JSON.stringify(c.n)}`);
  if (vus.has(c.n)) erreurs.push(`Numero de carte en double : ${c.n}`);
  vus.add(c.n);

  /* L'IDENTIFIANT. C'est lui que retiennent les retours, les corrections
     publiees et la fresque de reference : un doublon les melangerait, un
     identifiant absent les perdrait. */
  if (!I.idValide(c.id)) {
    erreurs.push(`${nom} : identifiant (id) absent ou mal forme : ${JSON.stringify(c.id)} (minuscules, chiffres et tirets).`);
  } else if (ids.has(c.id)) {
    erreurs.push(`${nom} : identifiant « ${c.id} » deja porte par la carte ${ids.get(c.id)}.`);
  } else {
    ids.set(c.id, c.n);
  }

  if (c.intro === true) {
    intros++;
    if (c.n !== 0) erreurs.push(`${nom} : la carte d'introduction doit porter le numero 0.`);
    if (c.lot !== null) erreurs.push(`${nom} : la carte d'introduction n'a pas de lot (lot: null).`);
  } else if (!LOTS.includes(c.lot)) {
    erreurs.push(`${nom} : lot hors de 1..5 : ${JSON.stringify(c.lot)}.`);
  } else {
    parLot.set(c.lot, parLot.get(c.lot) + 1);
  }

  if (!c.titre || typeof c.titre !== "string") erreurs.push(`${nom} : titre manquant.`);
  if (!Array.isArray(c.verso) || c.verso.length === 0) erreurs.push(`${nom} : verso manquant.`);
  /* `explication` est FACULTATIF : une carte sans explication doit rester
     valide. Mais si le champ est la, il doit etre de la meme forme que `verso`
     (une liste de paragraphes non vides), sinon l'espace animateur-ices
     afficherait un bloc vide ou le mot « undefined ». */
  if (c.explication !== undefined) {
    if (!Array.isArray(c.explication) || c.explication.length === 0) {
      erreurs.push(`${nom} : explication presente mais vide ; retirez le champ ou ecrivez-le.`);
    } else if (c.explication.some((p) => typeof p !== "string" || !p.trim())) {
      erreurs.push(`${nom} : explication, chaque paragraphe doit etre un texte non vide.`);
    }
  }
  if (c.n !== 0 && !(c.image && c.image.vignette && c.image.grand)) {
    erreurs.push(`${nom} : variantes d'image (vignette/grand) manquantes.`);
  }

  /* L'ILLUSTRATION ET SON CADRAGE, lus par le gabarit des cartes. L'original
     doit exister : c'est lui qu'on imprime. La version web est verifiee par
     scripts/fabriquer-illustrations.mjs --verifier. */
  const il = c.illustration;
  if (!il || typeof il.source !== "string" || !/^[a-z0-9-]+\.(png|jpg|webp)$/.test(il.source)) {
    erreurs.push(`${nom} : illustration.source absente ou mal nommee (attendu « identifiant.png|jpg|webp »).`);
  } else if (!existsSync(join(racine, "contenus", "illustrations", il.source))) {
    erreurs.push(`${nom} : original introuvable : contenus/illustrations/${il.source}`);
  }
  const cad = c.cadrage;
  if (!cad || !["plein", "sous-bandeau"].includes(cad.mode) || !["cover", "contain"].includes(cad.ajustement)
    || typeof cad.echelle !== "number" || !(cad.echelle > 0)
    || !cad.decalage || typeof cad.decalage.x !== "number" || typeof cad.decalage.y !== "number"
    || (cad.fond !== undefined && !/^#[0-9a-fA-F]{6}$/.test(cad.fond))) {
    erreurs.push(`${nom} : cadrage invalide : ${JSON.stringify(cad)}`);
  }
}
for (let i = 0; i < N; i++) if (!vus.has(i)) erreurs.push(`Numero de carte manquant : ${i} (les numeros doivent se suivre de 0 a ${N - 1}).`);
if (intros !== 1) erreurs.push(`Il faut exactement une carte intro (intro:true), trouve ${intros}.`);
for (const [lot, nb] of parLot) if (!nb) erreurs.push(`Le lot ${lot} ne contient aucune carte.`);

if (erreurs.length) {
  console.error("❌ cartes.json invalide :");
  for (const e of erreurs) console.error("  - " + e);
  process.exit(1);
}
console.log(`✅ cartes.json valide : ${N} cartes, numeros 0..${N - 1} uniques, identifiants uniques, une carte intro, 5 lots.`);
