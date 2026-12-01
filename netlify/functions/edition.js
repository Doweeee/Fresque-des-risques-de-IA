/* OUTIL D'EDITION DES CARTES : de la page a une proposition (pull request).

   L'outil (/edition/) prepare une mise a jour du jeu : textes, numeros, lots,
   illustrations, cadrages, couleurs. Cette fonction en fait UNE proposition sur
   GitHub, que quelqu'un relit et fusionne. Rien n'est publie d'ici : la
   fonction ne peut que proposer.

   Operations (POST JSON, toutes gardees par le code d'edition) :
     { op:"etat", jeton }                     -> configuration, propositions en attente, empreinte du jeu
     { op:"image", jeton, id, original, web } -> range une illustration (base64), rend ses references
     { op:"envoyer", jeton, auteur, motif, base, cartes, gabarit, images }
                                              -> ouvre la proposition, rend son adresse

   UNE IMAGE PAR APPEL. Une fonction Netlify recoit au plus 6 Mo par appel : les
   illustrations partent une a une (chacune devient un « blob » du depot), et
   l'envoi final ne transporte que leurs references.

   OU ECRIT-ELLE ? Variables d'environnement Netlify :
     EDITION_GITHUB_TOKEN  jeton GitHub (contenu + pull requests) sur le depot
                           EDITION_DEPOT_FORK, et rien d'autre.
     EDITION_DEPOT_CIBLE   « proprietaire/depot » qui recoit la proposition.
     EDITION_DEPOT_FORK    « proprietaire/depot » ou la branche est poussee
                           (une fork de la cible). Par defaut : la cible elle-meme.
     EDITION_BRANCHE       branche de la cible (defaut : main).
     EDITION_CODE          code d'acces a l'outil. Par defaut : ADMIN_TOKEN.
   Avec une fork dediee, le jeton n'a AUCUN droit sur le depot officiel : vole,
   il permet d'ouvrir des propositions, que personne n'est tenu d'accepter.

   CE QUE LA PAGE NE DECIDE PAS. Les chemins des fichiers, la nature et la taille
   des images, la validite du jeu : tout est fixe ou verifie ici, avec les memes
   regles que la CI (serveur/src/jeu.js). */
"use strict";
const crypto = require("crypto");
const { connectLambda } = require("@netlify/blobs");
const { magasin } = require("./lib/magasin.js");
const L = require("../../serveur/src/limites.js");
const J = require("../../serveur/src/jeu.js");
const IM = require("../../serveur/src/images.js");
const I = require("../../serveur/src/identites.js");

const CHEMINS = {
  cartes: "site/data/cartes.json",
  gabarit: "site/data/gabarit.json",
  reference: "site/data/fresque-reference.json"
};
const MAX_ORIGINAL = 4 * 1024 * 1024, MAX_WEB = 1024 * 1024;
const PREFIXE_BRANCHE = "edition/";
/* Trop d'essais de code faux depuis une meme adresse : on ralentit. */
const SEUIL_ECHECS = { limite: 10, fenetreMs: 60 * 60 * 1000 };

/* Remplacables par les tests (scripts/verifier-envoi-edition.cjs). */
const interne = {
  fetch: (...a) => globalThis.fetch(...a),
  env: () => process.env,
  maintenant: () => Date.now()
};

const json = (statut, corps) => ({
  statusCode: statut,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  body: JSON.stringify(corps)
});

function memeJeton(fourni, attendu) {
  if (!attendu || typeof fourni !== "string" || fourni.length !== attendu.length) return false;
  let diff = 0;
  for (let i = 0; i < attendu.length; i++) diff |= fourni.charCodeAt(i) ^ attendu.charCodeAt(i);
  return diff === 0;
}
const empreinte = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

function config() {
  const e = interne.env();
  const cible = e.EDITION_DEPOT_CIBLE || "";
  return {
    jeton: e.EDITION_GITHUB_TOKEN || "",
    cible,
    fork: e.EDITION_DEPOT_FORK || cible,
    branche: e.EDITION_BRANCHE || "main",
    code: e.EDITION_CODE || e.ADMIN_TOKEN || ""
  };
}
const valideDepot = (d) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(d);

/* --- GitHub ---------------------------------------------------------------- */

function github(cfg) {
  async function appel(methode, chemin, corps) {
    const r = await interne.fetch("https://api.github.com" + chemin, {
      method: methode,
      headers: {
        authorization: "Bearer " + cfg.jeton,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "fresque-outil-edition",
        "content-type": "application/json"
      },
      body: corps === undefined ? undefined : JSON.stringify(corps)
    });
    const texte = await r.text();
    let donnees = null;
    try { donnees = texte ? JSON.parse(texte) : null; } catch (e) { donnees = texte; }
    if (!r.ok) {
      const err = new Error("GitHub " + methode + " " + chemin + " -> " + r.status + " " + (donnees && donnees.message || ""));
      err.statut = r.status;
      throw err;
    }
    return donnees;
  }
  return {
    appel,
    lireFichier: async (depot, chemin, ref) => {
      const d = await appel("GET", `/repos/${depot}/contents/${chemin}?ref=${encodeURIComponent(ref)}`);
      return Buffer.from(d.content, "base64");
    }
  };
}

/* Les propositions de l'outil encore ouvertes sur la cible. */
async function enAttente(gh, cfg) {
  const prs = await gh.appel("GET", `/repos/${cfg.cible}/pulls?state=open&per_page=100`);
  return (prs || []).filter((p) => p.head && typeof p.head.ref === "string" && p.head.ref.startsWith(PREFIXE_BRANCHE))
    .map((p) => ({ numero: p.number, url: p.html_url, titre: p.title }));
}

/* --- Operations ----------------------------------------------------------- */

/* L'OUTIL PART DU DEPOT, pas du site deploye : apres une fusion, le site met
   une minute a suivre, et partir de sa version ferait refuser l'envoi. On rend
   donc les fichiers tels qu'ils sont sur la branche, avec l'empreinte qui
   servira a verifier, a l'envoi, que rien n'a bouge entre-temps. */
async function etat(gh, cfg) {
  const [brut, gab] = await Promise.all([CHEMINS.cartes, CHEMINS.gabarit].map((c) => gh.lireFichier(cfg.cible, c, cfg.branche)));
  return {
    ok: true, envoi: true, base: empreinte(brut),
    cartes: JSON.parse(brut.toString("utf8")), gabarit: JSON.parse(gab.toString("utf8")),
    // Identifiants qu'une nouvelle carte ne doit pas prendre (voir jeu.nouvelId).
    idsReserves: Object.values(I.NUMEROTATION_INITIALE),
    enAttente: await enAttente(gh, cfg)
  };
}

/* UNE ILLUSTRATION. L'original (pour l'impression) et sa version web (pour
   l'ecran) arrivent ensemble ; ils deviennent deux « blobs » du depot de
   travail. Le nom de la version web porte l'empreinte de l'original, comme le
   fait scripts/fabriquer-illustrations.mjs, que la CI rejoue pour verifier. */
async function image(gh, cfg, corps) {
  if (!I.idValide(corps.id)) return json(400, { erreur: "Carte inconnue." });
  let original, web;
  try {
    original = Buffer.from(String(corps.original || ""), "base64");
    web = Buffer.from(String(corps.web || ""), "base64");
  } catch (e) { return json(400, { erreur: "Image illisible." }); }
  if (!original.length || original.length > MAX_ORIGINAL) return json(413, { erreur: "Image trop lourde (4 Mo au plus)." });
  if (!web.length || web.length > MAX_WEB) return json(413, { erreur: "Version web trop lourde." });
  const o = IM.lire(original), w = IM.lire(web);
  if (!o) return json(400, { erreur: "L'image doit être un PNG, un JPEG ou un WebP." });
  if (!w || w.type !== "webp") return json(400, { erreur: "La version web doit être un WebP." });

  const [bo, bw] = await Promise.all([original, web].map((b) => gh.appel("POST", `/repos/${cfg.fork}/git/blobs`,
    { content: b.toString("base64"), encoding: "base64" })));
  const source = corps.id + "." + o.type;
  const webChemin = `assets/img/illustrations/${corps.id}-${empreinte(original).slice(0, 10)}.webp`;
  return json(200, { ok: true, illustration: { source, largeur: o.largeur, hauteur: o.hauteur, web: webChemin },
    blobs: { original: bo.sha, web: bw.sha } });
}

/* LA PROPOSITION. */
async function envoyer(gh, cfg, corps) {
  const auteur = String(corps.auteur || "").trim().slice(0, 60);
  const motif = String(corps.motif || "").trim().slice(0, 200);
  if (!auteur || !motif) return json(400, { erreur: "Indiquez votre prénom et la raison de la mise à jour." });
  if (!corps.cartes || !Array.isArray(corps.cartes.cartes)) return json(400, { erreur: "Jeu de cartes absent." });

  // 1. L'etat de la cible, tel qu'il est MAINTENANT.
  const ref = await gh.appel("GET", `/repos/${cfg.cible}/git/ref/heads/${cfg.branche}`);
  const tete = ref.object.sha;
  const [brutCartes, brutGabarit, brutRef] = await Promise.all(
    [CHEMINS.cartes, CHEMINS.gabarit, CHEMINS.reference].map((c) => gh.lireFichier(cfg.cible, c, tete)));
  /* LE JEU A-T-IL CHANGE DEPUIS QUE LA PAGE L'A CHARGE ? L'outil envoie le
     fichier entier : partir d'une version perimee effacerait une correction
     fusionnee entre-temps. On refuse, et la page reapplique ses changements
     sur la version du jour (son brouillon est fait de differences). */
  if (corps.base !== empreinte(brutCartes)) {
    return json(409, { erreur: "Les cartes ont changé sur le site depuis l'ouverture de l'outil. Rechargez la page : vos modifications seront reprises.", conflit: true });
  }
  const attente = await enAttente(gh, cfg);
  if (attente.length) {
    return json(409, { erreur: "Une mise à jour attend déjà d'être relue. Attendez qu'elle soit acceptée ou refusée.", enAttente: attente });
  }
  const avant = JSON.parse(brutCartes.toString("utf8"));
  const gabAvant = JSON.parse(brutGabarit.toString("utf8"));
  const refAvant = JSON.parse(brutRef.toString("utf8"));

  // 2. Le nouveau jeu : les cartes de la page, l'en-tete du depot.
  const parIdAvant = {};
  avant.cartes.forEach((c) => { parIdAvant[c.id] = c; });
  const images = corps.images && typeof corps.images === "object" ? corps.images : {};
  const fichiers = [];          // { path, sha|null }
  const cartes = corps.cartes.cartes.map((c) => {
    const sortie = Object.assign({}, c);
    const im = images[c.id];
    if (im) {
      const i = im.illustration || {};
      /* Les chemins sont refaits ICI a partir de l'identifiant : la page ne
         choisit pas ou l'on ecrit. */
      const attenduWeb = new RegExp("^assets/img/illustrations/" + c.id + "-[0-9a-f]{10}\\.webp$");
      if (!/^[0-9a-f]{40}$/.test((im.blobs || {}).original || "") || !/^[0-9a-f]{40}$/.test((im.blobs || {}).web || "")
        || !new RegExp("^" + c.id + "\\.(png|jpg|webp)$").test(i.source || "") || !attenduWeb.test(i.web || "")) {
        throw Object.assign(new Error("Illustration mal formee pour " + c.id), { client: true });
      }
      sortie.illustration = { source: i.source, largeur: i.largeur, hauteur: i.hauteur, web: i.web };
      fichiers.push({ path: "contenus/illustrations/" + i.source, sha: im.blobs.original });
      fichiers.push({ path: "site/" + i.web, sha: im.blobs.web });
    } else if (parIdAvant[c.id]) {
      // Sans nouvelle image, l'illustration reste celle du depot.
      sortie.illustration = parIdAvant[c.id].illustration;
    }
    /* Les images du site actuel (`image`) suivent la carte. Elles seront
       refabriquees depuis le nouveau gabarit. */
    if (parIdAvant[c.id] && parIdAvant[c.id].image) sortie.image = parIdAvant[c.id].image;
    else delete sortie.image;
    return sortie;
  });
  const apres = Object.assign({}, avant, { cartes });
  const gabApres = Object.assign({}, gabAvant, corps.gabarit && typeof corps.gabarit === "object"
    ? { tailleTitre: corps.gabarit.tailleTitre, tailleTitreMin: corps.gabarit.tailleTitreMin,
        tailleTexte: corps.gabarit.tailleTexte, tailleTexteMin: corps.gabarit.tailleTexteMin, lots: corps.gabarit.lots }
    : {});

  const erreurs = J.valider(apres).concat(J.validerGabarit(gabApres));
  // Une carte nouvelle sans illustration n'a pas d'original a imprimer.
  cartes.forEach((c) => { if (!parIdAvant[c.id] && !images[c.id]) erreurs.push("La carte « " + c.titre + " » n'a pas d'illustration."); });
  if (erreurs.length) return json(400, { erreur: "La mise à jour n'est pas valide.", details: erreurs.slice(0, 20) });

  const lignes = J.resume(avant, apres, gabAvant, gabApres);
  if (!lignes.length) return json(400, { erreur: "Rien n'a changé : il n'y a rien à envoyer." });

  // 3. Les fichiers qui changent.
  const ecrire = (chemin, objet) => fichiers.push({ path: chemin, contenu: JSON.stringify(objet, null, 2) + "\n" });
  ecrire(CHEMINS.cartes, apres);
  if (JSON.stringify(gabApres) !== JSON.stringify(gabAvant)) ecrire(CHEMINS.gabarit, gabApres);
  const refApres = J.ajusterReference(refAvant, cartes);
  if (JSON.stringify(refApres) !== JSON.stringify(refAvant)) {
    fichiers.push({ path: CHEMINS.reference, contenu: JSON.stringify(refApres, null, 1) + "\n" });
  }
  /* Les anciennes images qu'aucune carte n'utilise plus : remplacees, ou
     portees par une carte retiree. */
  const utilisees = new Set();
  cartes.forEach((c) => { if (c.illustration) { utilisees.add("contenus/illustrations/" + c.illustration.source); utilisees.add("site/" + c.illustration.web); } });
  avant.cartes.forEach((c) => {
    if (!c.illustration) return;
    ["contenus/illustrations/" + c.illustration.source, "site/" + c.illustration.web].forEach((p) => {
      if (!utilisees.has(p) && !fichiers.some((f) => f.path === p)) fichiers.push({ path: p, sha: null });
    });
  });

  // 4. Le depot de travail part de la cible a jour.
  if (cfg.fork !== cfg.cible) {
    await gh.appel("POST", `/repos/${cfg.fork}/merge-upstream`, { branch: cfg.branche }).catch(() => null);
  }
  const commitTete = await gh.appel("GET", `/repos/${cfg.fork}/git/commits/${tete}`);
  const arbre = await gh.appel("POST", `/repos/${cfg.fork}/git/trees`, {
    base_tree: commitTete.tree.sha,
    tree: fichiers.map((f) => f.contenu !== undefined
      ? { path: f.path, mode: "100644", type: "blob", content: f.contenu }
      : { path: f.path, mode: "100644", type: "blob", sha: f.sha })
  });
  const quand = new Date(interne.maintenant());
  const message = "Cartes : " + motif + "\n\n" + lignes.map((l) => "- " + l).join("\n")
    + "\n\nProposé par " + auteur + " depuis l'outil d'édition (/edition/).";
  const commit = await gh.appel("POST", `/repos/${cfg.fork}/git/commits`, {
    message, tree: arbre.sha, parents: [tete],
    author: { name: "Outil d'édition des cartes", email: "edition@fresquedesrisquesdelia.org", date: quand.toISOString() }
  });
  const slug = motif.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "mise-a-jour";
  const branche = PREFIXE_BRANCHE + quand.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-") + "-" + slug;
  await gh.appel("POST", `/repos/${cfg.fork}/git/refs`, { ref: "refs/heads/" + branche, sha: commit.sha });

  // 5. La proposition.
  const proprietaireFork = cfg.fork.split("/")[0];
  const corpsPr = "## " + motif + "\n\nProposée par **" + auteur + "** depuis l'outil d'édition des cartes.\n\n"
    + "### Ce qui change\n\n" + lignes.map((l) => "- " + l).join("\n")
    + "\n\n### Avant de fusionner\n\n"
    + "- [ ] Attendre le commit « Fabrication : PDF, images et textes des cartes », ajouté automatiquement quelques minutes après l'ouverture (Action « Fabrication des cartes »).\n"
    + "- [ ] Sur l'aperçu Netlify de cette proposition : le PDF des cartes (bouton Télécharger), la galerie et `/edition/` sont justes.\n"
    + "- [ ] La CI est verte sur le dernier commit.\n"
    + (refApres.aPlacer ? "- [ ] Nouvelle(s) carte(s) à placer dans la fresque de référence : " + refApres.aPlacer.join(", ") + ".\n" : "");
  const pr = await gh.appel("POST", `/repos/${cfg.cible}/pulls`, {
    title: "Cartes : " + motif,
    head: cfg.fork === cfg.cible ? branche : proprietaireFork + ":" + branche,
    base: cfg.branche,
    body: corpsPr,
    maintainer_can_modify: true
  });
  return json(200, { ok: true, pr: { numero: pr.number, url: pr.html_url }, resume: lignes });
}

/* --- Point d'entree --------------------------------------------------------- */

function ip(event) {
  const h = event.headers || {};
  return (h["x-nf-client-connection-ip"] || h["client-ip"] || (h["x-forwarded-for"] || "").split(",")[0] || "inconnue").trim();
}

exports.handler = async (event) => {
  try { connectLambda(event); } catch (e) { /* hors Lambda */ }
  if (event.httpMethod !== "POST") return json(405, { erreur: "Méthode non autorisée." });
  let corps;
  try { corps = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { erreur: "Requête illisible." }); }

  const cfg = config();
  if (!cfg.code) return json(503, { erreur: "L'outil d'édition n'est pas activé sur ce site." });

  /* LE CODE. Les essais rates sont comptes par adresse : au-dela de dix par
     heure, on refuse sans meme comparer. */
  const cleEchecs = "edition:" + ip(event);
  let compteur = null;
  try { compteur = await magasin("fresque-limites").get(cleEchecs, { type: "json" }); } catch (e) { /* sans magasin, pas de limite */ }
  if (L.atteinte(compteur, interne.maintenant(), SEUIL_ECHECS.limite, SEUIL_ECHECS.fenetreMs)) {
    return json(429, { erreur: "Trop d'essais. Réessayez dans une heure." });
  }
  if (!memeJeton(corps.jeton, cfg.code)) {
    try { await magasin("fresque-limites").setJSON(cleEchecs, L.incrementer(compteur, interne.maintenant(), SEUIL_ECHECS.fenetreMs)); } catch (e) { /* idem */ }
    return json(403, { erreur: "Code incorrect." });
  }
  if (corps.op === "verifier") return json(200, { ok: true, envoi: !!(cfg.jeton && valideDepot(cfg.cible) && valideDepot(cfg.fork)) });

  if (!cfg.jeton || !valideDepot(cfg.cible) || !valideDepot(cfg.fork)) {
    return json(503, { erreur: "L'envoi n'est pas configuré sur ce site (EDITION_GITHUB_TOKEN, EDITION_DEPOT_CIBLE)." });
  }
  const gh = github(cfg);
  try {
    if (corps.op === "etat") return json(200, await etat(gh, cfg));
    if (corps.op === "image") return await image(gh, cfg, corps);
    if (corps.op === "envoyer") return await envoyer(gh, cfg, corps);
    return json(400, { erreur: "Opération inconnue." });
  } catch (e) {
    if (e.client) return json(400, { erreur: e.message });
    console.error("[edition] " + e.message);
    return json(502, { erreur: "GitHub n'a pas accepté la demande. Réessayez dans un moment ; si cela persiste, prévenez l'équipe.", detail: e.statut || null });
  }
};
exports._interne = interne;
