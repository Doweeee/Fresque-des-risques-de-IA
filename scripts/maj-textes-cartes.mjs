/* REMET A JOUR LES TEXTES ECRITS A LA MAIN qui citent des numeros de cartes,
   des lots ou le nombre de cartes, d'apres cartes.json.

   Ce que serveur/tests/textes-cartes.test.mjs signale, ce script le corrige :
   - les cartes de chaque lot (minuteur, antiseche, guides FR et EN) :
     « Cartes 14 a 27 et 30 » ;
   - les numeros de la version courte du guide (« 34 Recherche en securite... ») ;
   - le nombre de cartes (« 38 cartes », « Download the 39 cards »).

   Une phrase deja juste n'est pas touchee : pas de difference inutile dans les
   propositions. Le nombre de cartes de la derniere fabrication
   (site/data/fabrication.json) dit quel nombre remplacer : a lancer AVANT
   scripts/fabriquer-cartes.mjs, qui le met a jour.

   Usage : node scripts/maj-textes-cartes.mjs */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const T = require("../serveur/src/textes-cartes.js");
const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lire = (p) => fs.readFileSync(path.join(RACINE, p), "utf8");
const cartes = JSON.parse(lire("site/data/cartes.json")).cartes;
const jouables = cartes.filter((c) => !c.intro);
const parLot = (l) => jouables.filter((c) => c.lot === l).map((c) => c.n);
const modifies = new Set();
const ecrire = (p, avant, apres) => { if (avant !== apres) { fs.writeFileSync(path.join(RACINE, p), apres); modifies.add(p); } };

// 1. Les cartes de chaque lot.
for (const { fichier, motif, langue } of T.DESCRIPTIONS_DE_LOTS) {
  const avant = lire(fichier);
  const apres = avant.replace(motif, (tout, lot, liste) => {
    const vrai = parLot(Number(lot));
    if (!vrai.length || T.numeros(liste).join() === vrai.slice().sort((a, b) => a - b).join()) return tout;
    const premier = liste.split(/\s/)[0];
    return tout.replace(liste, T.ecrire(vrai, langue, premier));
  });
  ecrire(fichier, avant, apres);
}

// 2. La version courte du guide : « 34 Recherche en securite de l'IA ».
{
  const p = "site/guide/index.html";
  const normal = (s) => s.replace(/&nbsp;|&#39;|’/g, (x) => (x === "&nbsp;" ? " " : "'")).replace(/\s+/g, " ").trim().toLowerCase();
  const avant = lire(p);
  const apres = avant.replace(/(<li><strong>Lot \d :<\/strong>)([\s\S]*?)(<\/li>)/g, (tout, a, liste, b) => {
    // La liste commence par une espace (« </strong> 3 Amelioration... ») :
    // le premier numero suit le debut de la liste OU une virgule.
    const neuve = liste.replace(/(^\s*|,\s*)(\d+)(\s+)([^,<]+)/g, (m, sep, n, esp, titre) => {
      const c = cartes.find((x) => normal(x.titre).startsWith(normal(titre)));
      return c && c.n !== Number(n) ? sep + c.n + esp + titre : m;
    });
    return a + neuve + b;
  });
  ecrire(p, avant, apres);
}

// 3. Le nombre de cartes, d'apres la derniere fabrication.
const fab = fs.existsSync(path.join(RACINE, "site/data/fabrication.json"))
  ? JSON.parse(lire("site/data/fabrication.json")) : null;
const ancien = fab && fab.compte;
if (ancien && (ancien.total !== cartes.length || ancien.jouables !== jouables.length)) {
  /* Un seul passage, avec une table : retirer une carte fait passer 39 a 38
     et 38 a 37 ; deux remplacements successifs compteraient deux fois. */
  const table = { [ancien.total]: cartes.length, [ancien.jouables]: jouables.length };
  const fichiers = [];
  const parcourir = (d) => {
    for (const e of fs.readdirSync(path.join(RACINE, d), { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else if (/\.(html|js)$/.test(e.name)) fichiers.push(p);
    }
  };
  parcourir("site");
  parcourir("netlify/functions");
  for (const p of fichiers) {
    const avant = lire(p);
    const apres = avant.replace(/\b(\d{2}) (cartes|cards)\b/g, (m, n, mot) => (table[n] !== undefined ? table[n] + " " + mot : m));
    ecrire(p, avant, apres);
  }
  /* On note le nombre que les textes disent desormais : relancer le script
     avant la fabrication ne recompterait pas une seconde fois. */
  fab.compte = { total: cartes.length, jouables: jouables.length };
  ecrire("site/data/fabrication.json", lire("site/data/fabrication.json"), JSON.stringify(fab, null, 2) + "\n");
}

// 4. Les couleurs des lots pour le reste du site (lots.css).
{
  const gab = JSON.parse(lire("site/data/gabarit.json"));
  const cible = path.join(RACINE, T.CHEMIN_CSS_LOTS);
  const avant = fs.existsSync(cible) ? lire(T.CHEMIN_CSS_LOTS) : "";
  ecrire(T.CHEMIN_CSS_LOTS, avant, T.cssLots(gab));
}

console.log(modifies.size
  ? "✅ Textes mis a jour : " + [...modifies].map((p) => p.replace(/\\/g, "/")).join(", ")
  : "✅ Textes deja a jour.");
