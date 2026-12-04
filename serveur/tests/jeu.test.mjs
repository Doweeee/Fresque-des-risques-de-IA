/* Regles du jeu de cartes (serveur/src/jeu.js). `node --test`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const J = require("../src/jeu.js");
const FICHIER = require("../../site/data/cartes.json");
const GABARIT = require("../../site/data/gabarit.json");
const REF = require("../../site/data/fresque-reference.json");
const copie = (o) => JSON.parse(JSON.stringify(o));

test("le jeu et le gabarit du depot sont valides", () => {
  assert.deepEqual(J.valider(FICHIER), []);
  assert.deepEqual(J.validerGabarit(GABARIT), []);
});

test("une renumerotation coherente est acceptee", () => {
  const f = copie(FICHIER);
  const a = f.cartes.find((c) => c.n === 14), b = f.cartes.find((c) => c.n === 15);
  a.n = 15; b.n = 14;
  assert.deepEqual(J.valider(f), []);
});

test("un trou ou un doublon de numero est refuse", () => {
  const f = copie(FICHIER);
  f.cartes.find((c) => c.n === 14).n = 15;
  const e = J.valider(f);
  assert.ok(e.some((x) => /double/.test(x)) && e.some((x) => /manquant : 14/.test(x)), e.join(" | "));
});

test("un lot vide, un identifiant en double, un cadrage farfelu sont refuses", () => {
  const f = copie(FICHIER);
  f.cartes.filter((c) => c.lot === 5).forEach((c) => { c.lot = 4; });
  f.cartes[2].id = f.cartes[1].id;
  f.cartes[3].cadrage.echelle = 50;
  const e = J.valider(f).join(" | ");
  assert.match(e, /lot 5 ne contient aucune carte/);
  assert.match(e, /deja porte/);
  assert.match(e, /cadrage invalide/);
});

test("une carte sans image du site actuel est acceptee (elle est fabriquee ensuite)", () => {
  const f = copie(FICHIER);
  delete f.cartes[5].image;
  assert.deepEqual(J.valider(f), []);
});

test("un gabarit aux couleurs mal formees est refuse", () => {
  const g = copie(GABARIT);
  g.lots["3"].bandeau = "violet";
  delete g.lots["5"];
  const e = J.validerGabarit(g).join(" | ");
  assert.match(e, /Lot 3 : couleur « bandeau »/);
  assert.match(e, /lot 5 absentes/);
});

test("une nouvelle carte recoit un identifiant tire de son titre, jamais un ancien", () => {
  assert.equal(J.nouvelId("Bulle spéculative de l'IA", FICHIER.cartes), "bulle-speculative-de-l-ia");
  // « Deepfake » existe deja : on n'ecrase pas son identite.
  assert.equal(J.nouvelId("Deepfake", FICHIER.cartes), "deepfake-2");
  // Une carte retiree garde son identifiant reserve : ses anciens retours le citent.
  const sans = FICHIER.cartes.filter((c) => c.id !== "robotique");
  assert.equal(J.nouvelId("Robotique", sans), "robotique-2");
  assert.equal(J.nouvelId("42", FICHIER.cartes), "carte");
});

test("une carte retiree quitte la fresque de reference, avec ses fleches", () => {
  const apres = FICHIER.cartes.filter((c) => c.id !== "deepfake");
  const r = J.ajusterReference(REF, apres);
  assert.ok(!r.tableau.cartes.some((c) => c.id === "deepfake"));
  assert.ok(!r.tableau.fleches.some((f) => f.de === "deepfake" || f.vers === "deepfake"));
  assert.ok(r.tableau.fleches.length < REF.tableau.fleches.length);
  assert.equal(r.aPlacer, undefined);
});

test("une carte ajoutee est notee « a placer »", () => {
  const apres = FICHIER.cartes.concat([{ n: 39, id: "nouvelle", intro: false, lot: 3, titre: "Nouvelle" }]);
  const r = J.ajusterReference(REF, apres);
  assert.deepEqual(r.aPlacer, ["nouvelle"]);
  assert.equal(r.tableau.cartes.length, REF.tableau.cartes.length);
});

test("le resume dit ce qui change, en clair", () => {
  const f = copie(FICHIER), g = copie(GABARIT);
  const a = f.cartes.find((c) => c.id === "deepfake"), b = f.cartes.find((c) => c.id === "manque-fiabilite");
  a.n = 15; b.n = 14; a.lot = 4; a.titre = "Hypertrucage";
  a.cadrage.echelle = 1.3;
  f.cartes = f.cartes.filter((c) => c.id !== "robotique");
  g.lots["2"].bandeau = "#000000";
  const r = J.resume(FICHIER, f, GABARIT, g);
  assert.ok(r.some((l) => /« Hypertrucage » : numéro 14 → 15, lot 3 → 4, titre/.test(l) && /cadrage/.test(l)), r.join("\n"));
  assert.ok(r.some((l) => /Carte retirée : 10\. « Robotique »/.test(l)));
  assert.ok(r.some((l) => /Couleurs du lot 2 : bandeau/.test(l)));
  assert.deepEqual(J.resume(FICHIER, FICHIER, GABARIT, GABARIT), []);
});
