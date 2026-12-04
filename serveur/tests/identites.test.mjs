/* IDENTITE DES CARTES (serveur/src/identites.js). `node --test`.

   Le garde-fou principal : la table de numerotation initiale ne bouge JAMAIS.
   C'est elle qui relit les donnees stockees avant les identifiants (retours,
   corrections, plans). La « mettre a jour » apres une renumerotation
   rattacherait ces anciennes donnees a d'autres cartes, exactement ce que les
   identifiants sont venus empecher. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const I = require("../src/identites.js");
const CARTES = require("../../site/data/cartes.json").cartes;

test("la numerotation initiale est figee : 39 cartes, 0 a 38", () => {
  const t = I.NUMEROTATION_INITIALE;
  assert.ok(Object.isFrozen(t));
  assert.deepEqual(Object.keys(t).map(Number), [...Array(39).keys()]);
  // Empreinte de la table : si ce test casse, c'est que quelqu'un l'a modifiee.
  // Ne pas « corriger » l'empreinte : remettre la table.
  assert.equal(Object.values(t).join(","),
    "intro,modele-ia,donnees-entrainement,amelioration-capacites,automatisation-travail,ia-cultivee,"
    + "boite-noire,autonomie,generation-images,recommandation-contenus,robotique,generation-texte-code,"
    + "strategies-recurrentes,capacites-emergentes,deepfake,manque-fiabilite,impact-environnemental,"
    + "affaiblissement-competences,sante-mentale,biais-discriminations,usage-malveillant,cyberattaques,"
    + "mesalignement,risques-systemiques,deluge-contenus,bioterrorisme,tromperie-strategique,"
    + "controle-oppression,armes-letales-autonomes,agi,course-en-avant,risques-existentiels,perte-controle,"
    + "superintelligence,recherche-securite,lignes-rouges,moratoire-international,supervision-democratique,"
    + "evaluations-independantes");
});

test("un identifiant contient une lettre : il ne se confond jamais avec un numero", () => {
  for (const ok of ["deepfake", "agi", "modele-ia", "lot-5-a"]) assert.ok(I.idValide(ok), ok);
  for (const ko of ["14", "", "Deepfake", "a_b", "-a", "a-", "a--b", "x".repeat(41), null, 14]) {
    assert.ok(!I.idValide(ko), JSON.stringify(ko));
  }
});

test("une reference stockee se lit selon son epoque", () => {
  assert.equal(I.idStocke("deepfake"), "deepfake");
  assert.equal(I.idStocke(14), "deepfake", "un nombre est un numero d'avant les identifiants");
  assert.equal(I.idStocke("14"), "deepfake");
  assert.equal(I.idStocke(99), null);
  assert.equal(I.idStocke("pas un id!"), null);
});

test("numero et identifiant se traduisent avec le jeu courant", () => {
  for (const c of CARTES) {
    assert.equal(I.idDeNumero(c.n, CARTES), c.id);
    assert.equal(I.numeroDeId(c.id, CARTES), c.n);
  }
  assert.equal(I.idDeNumero(999, CARTES), null);
  assert.equal(I.numeroDeId("inconnue", CARTES), null);
});

test("les cartes jouables excluent l'introduction", () => {
  const j = I.jouables(CARTES);
  assert.equal(j.length, CARTES.length - 1);
  assert.ok(!j.includes(0));
});
