/* Banc de l'envoi d'une mise a jour depuis l'outil d'edition
   (netlify/functions/edition.js), contre un FAUX GitHub en memoire.

   Ce qui est en jeu : une proposition qui efface une correction fusionnee
   entre-temps, une image ecrite hors de son dossier, un jeu invalide pousse
   sur le depot, un code devine par essais successifs. Rien de cela ne se
   voit avant d'avoir abime le depot : on le verifie ici, sans reseau.

   Usage : node scripts/verifier-envoi-edition.cjs */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const RACINE = path.resolve(__dirname, "..");

/* --- Magasin Netlify bouchonne (limitation des essais) --------------------- */
const m = new Map();
const faux = () => ({
  get: async (k) => (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : null),
  setJSON: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); },
  list: async () => ({ blobs: [] }), delete: async (k) => { m.delete(k); }
});
const cb = require.resolve("@netlify/blobs", { paths: [RACINE] });
require.cache[cb] = { id: cb, filename: cb, loaded: true, exports: { getStore: faux, connectLambda: () => {} } };

const fn = require(path.join(RACINE, "netlify/functions/edition.js"));
const J = require(path.join(RACINE, "serveur/src/jeu.js"));

const { fauxGithub } = require("./lib/faux-github.cjs");

/* --- Outils ---------------------------------------------------------------- */
let ok = 0, ko = 0;
const t = (n, c, d) => { if (c) { ok++; console.log("  ✅ " + n); } else { ko++; console.log("  ❌ " + n + (d ? "  → " + d : "")); } };
const CODE = "code-de-banc-0123456789";
let env = {};
fn._interne.env = () => env;
const appel = async (corps, ipe) => {
  const r = await fn.handler({ httpMethod: "POST", body: JSON.stringify(corps), headers: { "x-nf-client-connection-ip": ipe || "1.1.1.1" } });
  let d = null; try { d = JSON.parse(r.body); } catch (e) { /* vide */ }
  return { statut: r.statusCode, d };
};
// Un PNG minuscule mais valide, et un WebP minuscule mais valide.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAEUlEQVR4nGP4z8DwHxkzEC0AAPg/EPDkbOcLAAAAAElFTkSuQmCC", "base64");
const WEBP = Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoCAAMAAkA4JaQAA3AA/vuUAAA=", "base64");
const FICHIER = JSON.parse(fs.readFileSync(path.join(RACINE, "site/data/cartes.json"), "utf8"));
const GABARIT = JSON.parse(fs.readFileSync(path.join(RACINE, "site/data/gabarit.json"), "utf8"));
const copie = (o) => JSON.parse(JSON.stringify(o));

(async () => {
  console.log("\n--- Le code d'acces ---");
  env = {};
  t("sans code configure, l'outil est desactive", (await appel({ op: "etat", jeton: "x" })).statut === 503);
  env = { ADMIN_TOKEN: CODE };
  t("un mauvais code est refuse", (await appel({ op: "etat", jeton: "mauvais" }, "2.2.2.2")).statut === 403);
  t("le bon code est reconnu, et l'envoi est dit non configure",
    (await appel({ op: "verifier", jeton: CODE })).d.envoi === false);
  t("sans depot configure, l'envoi est refuse proprement", (await appel({ op: "etat", jeton: CODE })).statut === 503);
  for (let i = 0; i < 10; i++) await appel({ op: "etat", jeton: "essai" + i }, "3.3.3.3");
  t("au-dela de dix essais rates, l'adresse est ralentie", (await appel({ op: "etat", jeton: CODE }, "3.3.3.3")).statut === 429);
  env = { ADMIN_TOKEN: CODE, EDITION_CODE: "code-dedie-xyz" };
  t("un code dedie, s'il existe, remplace le code d'administration", (await appel({ op: "verifier", jeton: CODE })).statut === 403
    && (await appel({ op: "verifier", jeton: "code-dedie-xyz" })).statut === 200);

  for (const mode of ["meme depot", "fork dediee"]) {
    console.log("\n--- Envoi (" + mode + ") ---");
    const gh = fauxGithub();
    fn._interne.fetch = gh.fetch;
    const cible = "pause/fresque", fork = mode === "fork dediee" ? "outil/fresque" : cible;
    gh.refs.set(cible + ":main", gh.commit0);
    env = { ADMIN_TOKEN: CODE, EDITION_GITHUB_TOKEN: "jeton-github", EDITION_DEPOT_CIBLE: cible,
      ...(fork !== cible ? { EDITION_DEPOT_FORK: fork } : {}) };

    const e = await appel({ op: "etat", jeton: CODE });
    const base = crypto.createHash("sha256").update(fs.readFileSync(path.join(RACINE, "site/data/cartes.json"))).digest("hex");
    t("l'etat donne l'empreinte du jeu et aucune attente", e.statut === 200 && e.d.base === base && e.d.enAttente.length === 0, JSON.stringify(e.d));

    let r = await appel({ op: "image", jeton: CODE, id: "nouvelle-carte", original: Buffer.from("<svg/>").toString("base64"), web: WEBP.toString("base64") });
    t("un fichier qui n'est pas une image est refuse", r.statut === 400, JSON.stringify(r.d));
    r = await appel({ op: "image", jeton: CODE, id: "../../etc", original: PNG.toString("base64"), web: WEBP.toString("base64") });
    t("un identifiant forge est refuse", r.statut === 400);
    const img = await appel({ op: "image", jeton: CODE, id: "nouvelle-carte", original: PNG.toString("base64"), web: WEBP.toString("base64") });
    t("une image valide est rangee, ses dimensions lues dans le fichier",
      img.statut === 200 && img.d.illustration.source === "nouvelle-carte.png" && img.d.illustration.largeur === 2
      && img.d.illustration.hauteur === 3 && /^assets\/img\/illustrations\/nouvelle-carte-[0-9a-f]{10}\.webp$/.test(img.d.illustration.web), JSON.stringify(img.d));

    // La mise a jour : 14 et 15 echangent leur numero, 14 change de lot, une
    // carte est retiree, une carte ajoutee, une couleur change.
    const f = copie(FICHIER), g = copie(GABARIT);
    const dp = f.cartes.find((c) => c.id === "deepfake"), mf = f.cartes.find((c) => c.id === "manque-fiabilite");
    dp.n = 15; mf.n = 14; dp.lot = 4; dp.cadrage.echelle = 1.25;
    f.cartes = f.cartes.filter((c) => c.id !== "robotique");
    f.cartes.forEach((c) => { if (c.n > 10) c.n--; });
    f.cartes.push({ n: f.cartes.length, id: "nouvelle-carte", intro: false, lot: 3, titre: "Nouvelle carte",
      verso: ["Un texte."], cadrage: { mode: "plein", ajustement: "cover", echelle: 1, decalage: { x: 0, y: 0 } } });
    g.lots["2"].bandeau = "#123456";

    r = await appel({ op: "envoyer", jeton: CODE, auteur: "Léa", motif: "V2 test", base: "perime", cartes: f, gabarit: g, images: {} });
    t("une base perimee est refusee : on n'efface pas ce qui a ete fusionne entre-temps", r.statut === 409 && r.d.conflit, JSON.stringify(r.d));

    const mauvais = copie(f); mauvais.cartes.find((c) => c.id === "agi").n = 3;
    r = await appel({ op: "envoyer", jeton: CODE, auteur: "Léa", motif: "x", base, cartes: mauvais, gabarit: g, images: { "nouvelle-carte": img.d } });
    t("un jeu invalide est refuse avec la raison", r.statut === 400 && r.d.details.some((x) => /double/.test(x)), JSON.stringify(r.d));

    r = await appel({ op: "envoyer", jeton: CODE, auteur: "Léa", motif: "x", base, cartes: f, gabarit: g, images: {} });
    t("une carte ajoutee sans illustration est refusee", r.statut === 400 && /illustration/.test(JSON.stringify(r.d)), JSON.stringify(r.d));

    const pirate = copie(img.d); pirate.illustration.web = "assets/js/site.js";
    r = await appel({ op: "envoyer", jeton: CODE, auteur: "Léa", motif: "x", base, cartes: f, gabarit: g, images: { "nouvelle-carte": pirate } });
    t("un chemin d'ecriture choisi par la page est refuse", r.statut === 400, JSON.stringify(r.d));

    r = await appel({ op: "envoyer", jeton: CODE, auteur: "Léa", motif: "x", base, cartes: copie(FICHIER), gabarit: copie(GABARIT), images: {} });
    t("une mise a jour sans changement est refusee", r.statut === 400 && /Rien/.test(r.d.erreur), JSON.stringify(r.d));

    r = await appel({ op: "envoyer", jeton: CODE, auteur: "Léa", motif: "V2 : premiers essais", base, cartes: f, gabarit: g, images: { "nouvelle-carte": img.d } });
    t("la proposition est ouverte", r.statut === 200 && r.d.pr && r.d.pr.numero === 1, JSON.stringify(r.d));
    const pr = gh.prs[0];
    t("depuis la bonne branche et le bon depot", pr && /^edition\/\d{8}-\d{4}-v2-premiers-essais$/.test(pr.head.ref)
      && (fork === cible ? pr.headBrut === pr.head.ref : pr.headBrut === "outil:" + pr.head.ref), pr && pr.headBrut);
    t("la proposition dit ce qui change et qui la propose", /Léa/.test(pr.body) && /« Deepfake » : lot 3 → 4, cadrage/.test(pr.body) && /Numéros changés \(\d+ cartes\) : 11 → 10/.test(pr.body)
      && /Carte retirée/.test(pr.body) && /Carte ajoutée/.test(pr.body) && /Couleurs du lot 2/.test(pr.body), pr.body);

    // Le contenu du commit.
    const s = gh.refs.get(fork + ":" + pr.head.ref);
    const commit = gh.objets.get(s);
    const arbre = gh.objets.get(commit.tree).fichiers;
    const cartesApres = JSON.parse(arbre["site/data/cartes.json"]);
    t("le commit part de la tete de la cible", commit.parents[0] === gh.commit0);
    t("le jeu ecrit est valide", J.valider(cartesApres).length === 0, J.valider(cartesApres).join(" | "));
    t("l'en-tete du fichier est conserve", cartesApres._commentaire === FICHIER._commentaire && cartesApres.version === FICHIER.version);
    t("les cartes existantes gardent leur illustration et leurs images du site",
      cartesApres.cartes.find((c) => c.id === "deepfake").illustration.web === FICHIER.cartes.find((c) => c.id === "deepfake").illustration.web
      && !!cartesApres.cartes.find((c) => c.id === "deepfake").image);
    const nv = cartesApres.cartes.find((c) => c.id === "nouvelle-carte");
    t("la nouvelle carte a son illustration, rangee par le serveur", nv.illustration.source === "nouvelle-carte.png"
      && arbre["contenus/illustrations/nouvelle-carte.png"] && arbre["site/" + nv.illustration.web] && !nv.image);
    const robot = FICHIER.cartes.find((c) => c.id === "robotique").illustration;
    t("les images d'une carte retiree sont effacees", !arbre["contenus/illustrations/" + robot.source] && !arbre["site/" + robot.web]);
    t("les autres images ne bougent pas", !!arbre["contenus/illustrations/deepfake.jpg"]);
    t("la couleur changee est dans le gabarit", JSON.parse(arbre["site/data/gabarit.json"]).lots["2"].bandeau === "#123456");
    const ref = JSON.parse(arbre["site/data/fresque-reference.json"]);
    t("la fresque de reference perd la carte retiree et note la nouvelle « a placer »",
      !ref.tableau.cartes.some((c) => c.id === "robotique") && JSON.stringify(ref.aPlacer) === '["nouvelle-carte"]');

    r = await appel({ op: "envoyer", jeton: CODE, auteur: "Léa", motif: "encore", base, cartes: f, gabarit: g, images: { "nouvelle-carte": img.d } });
    t("tant qu'une proposition attend, une seconde est refusee", r.statut === 409 && r.d.enAttente.length === 1, JSON.stringify(r.d));
    t("et l'etat le dit a l'ouverture de l'outil", (await appel({ op: "etat", jeton: CODE })).d.enAttente[0].numero === 1);
  }

  console.log("\n" + (ko ? "❌" : "✅") + " Envoi depuis l'outil d'edition : " + ok + " verifications, " + ko + " echouees.\n");
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
