/* BROUILLON DE LA FRESQUE DE REFERENCE : ce qu'on refuse, et pourquoi.

   Un tableau mal forme ne casse pas bruyamment. Il produit une fresque ou deux
   cartes se superposent, ou une fleche part d'une carte absente et ne se
   dessine simplement pas : on cherche longtemps pourquoi le lien qu'on vient de
   tracer n'apparait nulle part. On refuse donc en amont ce qui ne se verrait
   qu'a l'oeil, trop tard. */
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const F = require("../src/fresque-brouillon.js");
const I = require("../src/identites.js");

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const REF = JSON.parse(fs.readFileSync(path.join(RACINE, "site/data/fresque-reference.json"), "utf8"));
const PLAN = REF.plan;
const base = () => ({ cartes: [{ n: 1, x: 100, y: 100 }, { n: 2, x: 400, y: 100 }],
  fleches: [{ id: "f1", de: 1, vers: 2, libelle: "mène à" }], textes: [] });

const CARTES = JSON.parse(fs.readFileSync(path.join(RACINE, "site/data/cartes.json"), "utf8")).cartes;

test("la fresque publiee aujourd'hui est valide", () => {
  // Le fichier parle en identifiants ; une page la recoit en numeros.
  const v = F.valider(I.planVersNumeros(REF.tableau, CARTES), PLAN);
  assert.equal(v.erreur, undefined, v.erreur);
  assert.equal(v.tableau.cartes.length, REF.tableau.cartes.length);
});

test("une carte posee deux fois est refusee", () => {
  const t = base(); t.cartes.push({ n: 1, x: 700, y: 100 });
  assert.match(F.valider(t, PLAN).erreur, /deux fois/);
});

test("une carte qui sort du plan est refusee, bord compris", () => {
  const t = base();
  t.cartes[0].x = PLAN.largeur - PLAN.carte.largeur + 1;
  assert.match(F.valider(t, PLAN).erreur, /sort du plan/);
  t.cartes[0].x = PLAN.largeur - PLAN.carte.largeur;
  assert.equal(F.valider(t, PLAN).erreur, undefined, "le bord exact doit passer");
});

test("un lien vers une carte absente est refuse, au lieu de disparaitre", () => {
  const t = base(); t.fleches.push({ id: "f2", de: 1, vers: 38 });
  assert.match(F.valider(t, PLAN).erreur, /absente/);
});

test("un lien d'une carte vers elle-meme est refuse", () => {
  const t = base(); t.fleches.push({ id: "f2", de: 1, vers: 1 });
  assert.match(F.valider(t, PLAN).erreur, /elle-même/);
});

test("deux liens ne peuvent pas porter la meme reference", () => {
  const t = base(); t.fleches.push({ id: "f1", de: 2, vers: 1 });
  assert.match(F.valider(t, PLAN).erreur, /même référence/);
});

test("une fresque sans carte est refusee", () => {
  assert.match(F.valider({ cartes: [], fleches: [] }, PLAN).erreur, /sans carte/);
});

test("un libelle trop long est coupe, pas refuse", () => {
  const t = base(); t.fleches[0].libelle = "x".repeat(F.MAX_LIBELLE + 40);
  assert.equal(F.valider(t, PLAN).tableau.fleches[0].libelle.length, F.MAX_LIBELLE);
});

test("une etiquette vide est jetee sans faire echouer le reste", () => {
  const t = base(); t.textes = [{ id: "t1", x: 10, y: 10, contenu: "  " }, { id: "t2", x: 20, y: 20, contenu: "Lot 1" }];
  const v = F.valider(t, PLAN);
  assert.equal(v.tableau.textes.length, 1);
  assert.equal(v.tableau.textes[0].contenu, "Lot 1");
});

test("publier ne touche qu'au tableau", () => {
  const f = F.appliquer(REF, base());
  assert.equal(f.version, REF.version);
  assert.deepEqual(f.plan, REF.plan);
  assert.equal(f._commentaire, REF._commentaire);
  assert.equal(f.tableau.cartes.length, 2);
});

test("le resume dit ce qui a bouge, pour relire avant de deposer", () => {
  const avant = base();
  const apres = JSON.parse(JSON.stringify(avant));
  apres.cartes[0].x += 40;
  apres.fleches.push({ id: "f9", de: 2, vers: 1 });
  const r = F.resume(avant, apres);
  assert.equal(r.cartesDeplacees, 1);
  assert.equal(r.liensAjoutes, 1);
  assert.equal(r.liensRetires, 0);
});

/* LE TRAJET CHOISI A LA MAIN SURVIT A L'ALLER-RETOUR.

   Une fleche dont on a regle le trajet le perdait au premier enregistrement si
   le service ne connaissait pas le champ : on refaisait le reglage a chaque
   publication, sans comprendre pourquoi il ne tenait pas. */
test("la courbure voulue d'un lien est conservee", () => {
  const t = base();
  t.fleches[0].courbe = { x: -120, y: 65 };
  const v = F.valider(t, PLAN);
  assert.equal(v.erreur, undefined, v.erreur);
  assert.deepEqual(v.tableau.fleches[0].courbe, { x: -120, y: 65 });
});

test("une courbure absurde est ramenee dans les limites du plan", () => {
  const t = base();
  t.fleches[0].courbe = { x: 99999, y: -99999 };
  const v = F.valider(t, PLAN);
  assert.deepEqual(v.tableau.fleches[0].courbe, { x: 600, y: -600 });
});

test("un lien sans courbure n'en gagne pas une", () => {
  const v = F.valider(base(), PLAN);
  assert.ok(!("courbe" in v.tableau.fleches[0]),
    "un plan sans courbure voulue doit rester celui d'avant");
  // Ecrire un ecart nul revient a ne rien ecrire.
  const t = base(); t.fleches[0].courbe = { x: 0, y: 0 };
  assert.ok(!("courbe" in F.valider(t, PLAN).tableau.fleches[0]));
});

test("deux plans qui ne different que par la courbure ne sont pas identiques", () => {
  // Sinon le calque se croirait rattrape par le depot et effacerait le reglage.
  const a = base(), b = base();
  b.fleches[0].courbe = { x: 40, y: 0 };
  assert.ok(!F.identique(a, b));
  assert.ok(F.identique(a, base()));
});

/* --- Identifiants ------------------------------------------------------- */

test("un plan en numeros et le meme plan en identifiants sont identiques", () => {
  const enN = I.planVersNumeros(REF.tableau, CARTES);
  assert.ok(F.identique(REF.tableau, enN));
  assert.ok(F.identique(I.planVersIds(enN, CARTES), REF.tableau));
});

/* Un ancien plan stocke dans le calque (numeros d'avant les identifiants),
   relu apres une renumerotation : chaque carte et chaque fleche doivent
   rester attachees a LEUR carte. */
test("apres une renumerotation, un ancien plan stocke suit ses cartes", () => {
  const renum = CARTES.map((c) => c.id === "deepfake" ? { ...c, n: 15 }
    : c.id === "manque-fiabilite" ? { ...c, n: 14 } : c);
  const ancien = { cartes: [{ n: 14, x: 10, y: 20 }, { n: 22, x: 300, y: 20 }],
    fleches: [{ id: "f1", de: 14, vers: 22, libelle: "" }], textes: [] };
  const lu = I.planVersNumeros(ancien, renum);
  assert.deepEqual(lu.cartes.map((c) => c.n), [15, 22], "Deepfake porte desormais le 15");
  assert.equal(lu.fleches[0].de, 15);
  assert.deepEqual(I.planVersIds(lu, renum).cartes.map((c) => c.id), ["deepfake", "mesalignement"]);
});

test("une carte retiree du jeu disparait du plan, avec ses fleches", () => {
  const sans = CARTES.filter((c) => c.id !== "deepfake");
  const lu = I.planVersNumeros({ cartes: [{ id: "deepfake", x: 0, y: 0 }, { id: "mesalignement", x: 300, y: 0 }],
    fleches: [{ id: "f1", de: "deepfake", vers: "mesalignement" }], textes: [] }, sans);
  assert.deepEqual(lu.cartes.map((c) => c.n), [22]);
  assert.equal(lu.fleches.length, 0);
});

test("une carte ajoutee au jeu peut etre posee", () => {
  const plus = CARTES.concat([{ n: 39, id: "nouvelle-carte", intro: false, lot: 3, titre: "Nouvelle" }]);
  const t = base(); t.cartes.push({ n: 39, x: 700, y: 100 });
  assert.equal(F.valider(t, PLAN, plus).erreur, undefined);
  assert.match(F.valider(t, PLAN).erreur, /inconnue/, "et refusee tant qu'elle n'est pas dans le jeu");
});
