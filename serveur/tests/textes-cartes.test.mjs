/* LES TEXTES QUI PARLENT DES CARTES DISENT-ILS VRAI ?

   Le nombre de cartes, leur numero et leur lot changent d'une version du jeu a
   l'autre (ajout d'une carte, renumerotation, carte deplacee d'un lot a
   l'autre). Le code lit cartes.json, mais une vingtaine de phrases ecrites a la
   main le repetent : « 38 cartes », « Lot 3 : cartes 14 a 27 et 30 »,
   « 34 Recherche en securite de l'IA »... Ce sont des pages statiques, et le
   guide en tire son PDF : les rendre dynamiques les compliquerait pour un
   changement qui arrive une fois par version du jeu.

   Ce test tient donc la liste a la place de la memoire de chacun. Il ne corrige
   rien : il dit, fichier par fichier, quelle phrase ne correspond plus a
   cartes.json. `node --test`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const lire = (p) => fs.readFileSync(path.join(RACINE, p), "utf8");
const CARTES = JSON.parse(lire("site/data/cartes.json")).cartes;
const JOUABLES = CARTES.filter((c) => !c.intro);
const PAR_N = new Map(CARTES.map((c) => [c.n, c]));
const LOT = (l) => JOUABLES.filter((c) => c.lot === l).map((c) => c.n).sort((a, b) => a - b);

/* « cartes 14 à 27 et 30 », « Cartes 28, 29, 31, 32 et 33 », « cards 1 to 6 »
   -> l'ensemble des numeros. */
function numeros(texte) {
  const t = texte.replace(/^\s*(cartes|cards)\s+/i, "");
  const out = [];
  for (const morceau of t.split(/\s*(?:,|\bet\b|\band\b)\s*/)) {
    const m = /^(\d+)\s*(?:à|to|-|–)\s*(\d+)$/.exec(morceau.trim());
    if (m) { for (let i = +m[1]; i <= +m[2]; i++) out.push(i); continue; }
    const s = /^(\d+)$/.exec(morceau.trim());
    if (s) out.push(+s[1]);
  }
  return out.sort((a, b) => a - b);
}
const dire = (l) => l.join(", ");

/* Chaque endroit qui annonce le contenu des lots, avec la facon de l'y lire. */
const DESCRIPTIONS_DE_LOTS = [
  { fichier: "site/animateurs/minuteur/minuteur.js", motif: /lot: (\d),\s*quoi: '((?:Cartes) [^.]*)\./g },
  { fichier: "site/animateurs/antiseche/index.html", motif: /data-lot="(\d)">[\s\S]*?<td>(Cartes [^.<]*)/g },
  { fichier: "site/guide/index.html", motif: /Lot (\d) ·[^<]*<span class="cartes">(cartes [^<]*)</g },
  { fichier: "site/en/guide/index.html", motif: /Set (\d) ·[^<]*<span class="cartes">(cards [^<]*)</g }
];

for (const { fichier, motif } of DESCRIPTIONS_DE_LOTS) {
  test(`${fichier} : chaque lot annonce les bonnes cartes`, () => {
    const trouves = [...lire(fichier).matchAll(motif)];
    assert.equal(trouves.length, 5, `les 5 lots devraient y etre decrits, trouve ${trouves.length}`);
    for (const [, lot, texte] of trouves) {
      assert.equal(dire(numeros(texte)), dire(LOT(+lot)),
        `${fichier}, lot ${lot} : le texte dit « ${texte.trim()} », cartes.json dit ${dire(LOT(+lot))}`);
    }
  });
}

/* LA VERSION COURTE DU GUIDE cite des cartes par numero ET titre. Apres une
   renumerotation, « 34 Recherche en securite de l'IA » designerait une autre
   carte que celle qu'on nomme. */
test("site/guide/index.html : la version courte nomme chaque carte par son vrai numero", () => {
  const normal = (s) => s.replace(/&nbsp;|&#39;|’/g, (x) => (x === "&nbsp;" ? " " : "'"))
    .replace(/\s+/g, " ").trim().toLowerCase();
  const items = [...lire("site/guide/index.html").matchAll(/<li><strong>Lot (\d) :<\/strong>([\s\S]*?)<\/li>/g)];
  assert.ok(items.length >= 5, "la liste de la version courte a change de forme : adapter ce test");
  for (const [, lot, liste] of items) {
    // Une virgule SUIVIE D'UN NUMERO separe deux cartes : un titre peut en
    // contenir une (« IA cultivee, pas programmee »).
    for (const brut of liste.replace(/<[^>]+>/g, "").split(/,\s*(?=\d+\s)/)) {
      const m = /^\s*(\d+)\s+([\s\S]+?)\s*$/.exec(brut);
      if (!m) continue;
      const c = PAR_N.get(+m[1]);
      assert.ok(c, `version courte : la carte ${m[1]} n'existe pas`);
      // Le guide peut abreger un titre long (« 36 Moratoire international ») :
      // il doit en etre le debut.
      assert.ok(normal(c.titre).startsWith(normal(m[2])),
        `version courte : la carte ${m[1]} s'appelle « ${c.titre} », pas « ${m[2].trim()} »`);
      assert.equal(c.lot, +lot, `version courte : « ${c.titre} » est dans le lot ${c.lot}, pas le ${lot}`);
    }
  }
});

/* LE NOMBRE DE CARTES. Tout nombre de 30 a 99 suivi de « cartes » ou « cards »
   dans les pages et les e-mails doit etre le nombre de cartes jouables ou le
   nombre total. (Les petits nombres, « 4 cartes par feuille », « 8 cartes dans
   le pool », sont d'une autre nature et ne sont pas regardes.) */
test("le nombre de cartes annonce correspond au jeu", () => {
  const permis = new Set([JOUABLES.length, CARTES.length]);
  const fichiers = [];
  const parcourir = (d) => {
    for (const e of fs.readdirSync(path.join(RACINE, d), { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else if (/\.(html|js|mjs|json)$/.test(e.name) && !/\.min\./.test(e.name)) fichiers.push(p);
    }
  };
  parcourir("site");
  parcourir("netlify/functions");
  /* Les commentaires du code ne sont lus par personne d'autre que nous : on les
     blanchit, en gardant leurs retours a la ligne pour que les numeros de
     ligne restent justes. */
  const blanchir = (s) => s.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, " "))
    .replace(/^\s*\/\/.*$/gm, "");
  const faux = [];
  for (const f of fichiers) {
    blanchir(lire(f)).split("\n").forEach((ligne, i) => {
      for (const m of ligne.matchAll(/\b([3-9]\d) (?:cartes|cards)\b/gi)) {
        if (!permis.has(+m[1])) faux.push(`${f}:${i + 1} « ${m[0]} »`);
      }
    });
  }
  assert.deepEqual(faux, [], `le jeu compte ${JOUABLES.length} cartes jouables (${CARTES.length} avec l'introduction) :\n  `
    + faux.join("\n  "));
});
