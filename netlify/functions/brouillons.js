/* BROUILLONS DE CARTES : corriger une carte la ou on lit les retours.

   Regles pures : serveur/src/brouillons.js. Stockage : Netlify Blobs, magasin
   "fresque-brouillons".

   GET  ?jeton=<...>                      -> { brouillons, resume }
   POST { action:"enregistrer", n, titre?, verso?, explication?, jeton }
   POST { action:"oublier", n, jeton }
   POST { action:"publier", jeton }       -> { fichier } : cartes.json complet
   POST { action:"fresque-enregistrer", tableau, jeton }
   POST { action:"fresque-publier", jeton } -> { fichier } : fresque-reference.json

   PAS DE PUBLICATION AUTOMATIQUE. « Publier » rend le fichier, il ne l'ecrit
   nulle part : la fonction n'a pas de droit d'ecriture sur le depot, et lui en
   donner un signifierait poser un jeton GitHub dans une fonction publique,
   garde par le seul jeton de moderation. Le fichier se depose a la main, la CI
   le valide, quelqu'un relit. C'est une etape de plus et une surface d'attaque
   de moins.

   LES BROUILLONS SONT COTE SERVEUR, pas dans le navigateur : plusieurs
   personnes moderent, et on ne perd pas son travail en changeant d'appareil.
*/
"use strict";
const { connectLambda } = require("@netlify/blobs");
/* Les donnees vont dans le magasin du SITE en production, et dans un bac a
   sable propre au deploiement sur une version de test (voir lib/magasin.js). */
const { magasin } = require("./lib/magasin.js");
const B = require("../../serveur/src/brouillons.js");
const FB = require("../../serveur/src/fresque-brouillon.js");
/* Les pages parlent en NUMEROS de carte, le magasin en IDENTIFIANTS fixes : on
   traduit ici, a la frontiere, avec cartes.json (voir serveur/src/identites.js).
   Ce qui a ete stocke avant les identifiants porte un numero et se relit avec
   la numerotation de l'epoque. */
const I = require("../../serveur/src/identites.js");
const fs = require("fs");
const path = require("path");

function store() { return magasin("fresque-brouillons"); }

const json = (s, c) => ({
  statusCode: s,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  body: JSON.stringify(c)
});

/* Comparaison a duree constante : sans elle, le temps de reponse laisse
   deviner le jeton caractere par caractere. */
function memeJeton(fourni, attendu) {
  if (!attendu || typeof fourni !== "string" || fourni.length !== attendu.length) return false;
  let diff = 0;
  for (let i = 0; i < attendu.length; i++) diff |= fourni.charCodeAt(i) ^ attendu.charCodeAt(i);
  return diff === 0;
}

/* La source des cartes, lue sur le disque comme la table des communes. Elle
   voyage avec la fonction grace a `included_files` (voir netlify.toml). */
function lireSource(nom) {
  const candidats = [
    path.join(__dirname, "..", "..", "site", "data", nom),
    path.join(process.cwd(), "site", "data", nom)
  ];
  for (const f of candidats) {
    try { if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { /* suivant */ }
  }
  const e = new Error(nom + " introuvable. Cherche a : " + candidats.join(", ")
    + ". Si ce message apparait en production, c'est que `included_files` ne le couvre plus.");
  e.code = "SOURCE_ABSENTE";
  throw e;
}
const lireCartes = () => lireSource("cartes.json");
const lireFresque = () => lireSource("fresque-reference.json");
const CLE_FRESQUE = "fresque";
const CLE_PUBLIE = "publie";
const CLE_PUBLIE_FRESQUE = "publie-fresque";

/* L'HISTORIQUE DE LA FRESQUE. Publier ecrasait le plan precedent : une fausse
   manoeuvre sur trente-huit cartes ne se defaisait qu'en les replacant une a
   une. Chaque publication archive donc l'etat qu'elle remplace, et l'on peut
   recharger une version anterieure dans l'editeur pour la republier.

   UNE CLE PAR VERSION, horodatee : la liste se trie sans lire le contenu, et
   une version ne se perd pas dans un tableau qu'on reecrit en entier. On en
   garde vingt : au-dela, ce n'est plus un filet de securite, c'est une archive
   que personne ne relit. */
const PREFIXE_VERSION = "fresque-v:";
const MAX_VERSIONS = 20;

async function archiver(s, tableau, quand) {
  if (!tableau) return;
  await s.setJSON(PREFIXE_VERSION + quand, { quand: quand, tableau: tableau });
  const { blobs } = await s.list({ prefix: PREFIXE_VERSION }).catch(() => ({ blobs: [] }));
  const cles = (blobs || []).map((b) => b.key).sort();   // horodatees : l'ordre des cles est l'ordre du temps
  for (const vieille of cles.slice(0, Math.max(0, cles.length - MAX_VERSIONS))) {
    await s.delete(vieille).catch(() => {});
  }
}

async function lireVersions(s) {
  const { blobs } = await s.list({ prefix: PREFIXE_VERSION }).catch(() => ({ blobs: [] }));
  const out = [];
  for (const b of blobs || []) {
    const v = await s.get(b.key, { type: "json" }).catch(() => null);
    if (v && v.tableau) {
      out.push({ quand: v.quand, cartes: (v.tableau.cartes || []).length,
        fleches: (v.tableau.fleches || []).length });
    }
  }
  return out.sort((a, b) => b.quand - a.quand);
}

/* LE PLAN PUBLIE EN LIGNE, nettoye a chaque lecture comme celui des cartes :
   le jour ou le depot le porte, il n'a plus rien a ajouter. */
async function lirePublieFresque(s, fichier) {
  const v = await s.get(CLE_PUBLIE_FRESQUE, { type: "json" }).catch(() => null);
  if (!v || !v.tableau) return null;
  return FB.identique(v.tableau, fichier.tableau) ? null : v.tableau;
}

/* LE CALQUE PUBLIE, lu par le site et nettoye a chaque lecture. Un champ egal a
   la source n'y a plus rien a faire : voir B.residu(). */
async function lirePublie(s, source) {
  const v = await s.get(CLE_PUBLIE, { type: "json" }).catch(() => null);
  return B.residu((v && v.cartes) || [], source.cartes);
}

const cle = (id) => "brouillon:" + id;
/* Chaque brouillon est rendu sous sa forme courante (`id`), avec la cle sous
   laquelle il est REELLEMENT range (`_cle`) : un brouillon d'avant les
   identifiants vit sous « brouillon:14 », et c'est cette cle-la qu'il faut
   effacer. `_cle` ne sort jamais vers une page (voir pourPage). */
async function lireBrouillons(s) {
  const liste = await s.list({ prefix: "brouillon:" }).catch(() => ({ blobs: [] }));
  const out = [];
  for (const b of liste.blobs || []) {
    const v = B.normaliser(await s.get(b.key, { type: "json" }).catch(() => null));
    if (v) out.push(Object.assign(v, { _cle: b.key }));
  }
  return out;
}
const sansCle = (b) => { const x = Object.assign({}, b); delete x._cle; return x; };
/* Ce qu'une page recoit : le numero courant, sans la cle interne, et sans les
   brouillons dont la carte a disparu du jeu. */
function pourPage(liste, cartes) {
  return liste.map((b) => B.pourPage(sansCle(b), cartes))
    .filter(Boolean).sort((a, b2) => a.n - b2.n);
}
/* Le calque stocke ne garde pas le numero : il change, l'identifiant non. */
const sansNumero = (b) => { const x = Object.assign({}, b); delete x.n; return x; };

exports.handler = async (event) => {
  try { connectLambda(event); } catch (e) { /* hors Lambda */ }

  const q = event.queryStringParameters || {};
  const corps = (() => {
    try { return JSON.parse(event.body || "{}"); } catch (e) { return null; }
  })();
  const jeton = (corps && corps.jeton) || q.jeton || "";

  /* TOUT EST RESERVE A LA MODERATION, lecture comprise : un brouillon est une
     correction non relue, qui ne doit pas se lire comme un texte publie. */
  if (!memeJeton(jeton, process.env.ADMIN_TOKEN || "")) {
    return json(403, { erreur: "Jeton incorrect." });
  }

  let source;
  try { source = lireCartes(); }
  catch (e) {
    console.error("[brouillons] " + e.message);
    return json(503, { erreur: "Le service est momentanément indisponible." });
  }

  const s = store();

  if (event.httpMethod === "GET") {
    const brouillons = await lireBrouillons(s);
    const fresque = await s.get(CLE_FRESQUE, { type: "json" }).catch(() => null);
    const publie = await lirePublie(s, source);
    let fresquePubliee = null;
    try { fresquePubliee = await lirePublieFresque(s, lireFresque()); } catch (e) { /* sans fichier, pas de calque */ }
    return json(200, { ok: true, brouillons: pourPage(brouillons, source.cartes),
      resume: B.resume(brouillons, source.cartes),
      fresque: fresque ? I.planVersNumeros(fresque.tableau, source.cartes) : null,
      fresquePubliee: fresquePubliee ? I.planVersNumeros(fresquePubliee, source.cartes) : null,
      publie: B.resume(publie, source.cartes) });
  }
  if (event.httpMethod !== "POST") return json(405, { erreur: "Méthode non autorisée." });
  if (!corps) return json(400, { erreur: "Requête illisible." });

  if (corps.action === "oublier") {
    const id = I.idDeNumero(B.numeroDeCarte(corps.n, source.cartes), source.cartes);
    if (!id) return json(400, { erreur: "Carte inconnue." });
    for (const b of await lireBrouillons(s)) {
      if (b.id === id) await s.delete(b._cle).catch(() => {});
    }
    return json(200, { ok: true });
  }

  /* LA FRESQUE DE REFERENCE. Un seul brouillon, et non un par carte : on
     deplace des cartes les unes par rapport aux autres, l'etat n'a de sens
     qu'entier. */
  if (corps.action === "fresque-enregistrer") {
    let publiee;
    try { publiee = lireFresque(); }
    catch (e) { console.error("[brouillons] " + e.message); return json(503, { erreur: "Le service est momentanément indisponible." }); }
    const v = FB.valider(corps.tableau, publiee.plan, source.cartes);
    if (v.erreur) return json(400, { erreur: v.erreur });
    const tableau = I.planVersIds(v.tableau, source.cartes);
    await s.setJSON(CLE_FRESQUE, { quand: Date.now(), tableau: tableau });
    return json(200, { ok: true, resume: FB.resume(publiee.tableau, tableau) });
  }

  if (corps.action === "fresque-oublier") {
    await s.delete(CLE_FRESQUE).catch(() => {});
    return json(200, { ok: true });
  }

  /* PUBLIER LE PLAN LE MET EN LIGNE, LUI AUSSI. Le plan de la fresque de
     reference ne touche ni les cartes ni la planche imprimee : c'est une mise
     en page, lue par le seul outil. Il n'y a donc aucune raison de la faire
     passer par un telechargement, un depot et une relecture. */
  if (corps.action === "fresque-publier") {
    let publiee;
    try { publiee = lireFresque(); }
    catch (e) { console.error("[brouillons] " + e.message); return json(503, { erreur: "Le service est momentanément indisponible." }); }
    const b = await s.get(CLE_FRESQUE, { type: "json" }).catch(() => null);
    if (!b || !b.tableau) return json(400, { erreur: "Aucune modification à publier." });
    /* ON REVALIDE AVANT DE PUBLIER. Le brouillon a pu etre enregistre par une
       version plus ancienne du code, ou la fresque publiee avoir change depuis. */
    const v = FB.valider(I.planVersNumeros(b.tableau, source.cartes), publiee.plan, source.cartes);
    if (v.erreur) return json(400, { erreur: v.erreur });
    v.tableau = I.planVersIds(v.tableau, source.cartes);
    /* ON ARCHIVE CE QU'ON REMPLACE, pas ce qu'on pose : l'etat d'avant est le
       seul qui disparaitrait. Et on n'archive QUE s'il differe de ce qu'on
       pose : republier une ancienne version ramene le plan du depot en ligne,
       et `lirePublieFresque` rend alors null, comme lorsque rien n'a jamais ete
       publie. Sans cette comparaison, chaque retour en arriere ajoutait une
       copie de plus du plan du depot a l'historique. */
    const avant = (await lirePublieFresque(s, publiee)) || publiee.tableau;
    const quand = Date.now();
    if (!FB.identique(avant, v.tableau)) await archiver(s, avant, quand);
    await s.setJSON(CLE_PUBLIE_FRESQUE, { quand: quand, tableau: v.tableau });
    await s.delete(CLE_FRESQUE).catch(() => {});
    return json(200, { ok: true, enLigne: true,
      resume: FB.resume(publiee.tableau, v.tableau),
      versions: await lireVersions(s) });
  }

  /* LES VERSIONS PRECEDENTES, pour en recharger une dans l'editeur. On rend la
     liste, puis le plan demande : deux appels, parce qu'on parcourt la liste
     souvent et qu'on ne charge qu'une version a la fois. */
  if (corps.action === "fresque-versions") {
    return json(200, { ok: true, versions: await lireVersions(s) });
  }

  if (corps.action === "fresque-version") {
    const v = await s.get(PREFIXE_VERSION + Number(corps.quand), { type: "json" }).catch(() => null);
    if (!v || !v.tableau) return json(404, { erreur: "Cette version n'existe plus." });
    return json(200, { ok: true, tableau: I.planVersNumeros(v.tableau, source.cartes), quand: v.quand });
  }

  /* LE FICHIER DU PLAN, POUR LE DEPOT. Separe de la publication, et sans
     urgence : rien d'imprime n'en depend. On le replie pour que le depot reste
     la memoire du projet, et le calque se vide alors tout seul. */
  if (corps.action === "fresque-telecharger") {
    let publiee;
    try { publiee = lireFresque(); }
    catch (e) { console.error("[brouillons] " + e.message); return json(503, { erreur: "Le service est momentanément indisponible." }); }
    const b = await s.get(CLE_FRESQUE, { type: "json" }).catch(() => null);
    const enLigne = await lirePublieFresque(s, publiee);
    const tableau = (b && b.tableau) || enLigne;
    if (!tableau) return json(400, { erreur: "Aucune modification à déposer." });
    const v = FB.valider(I.planVersNumeros(tableau, source.cartes), publiee.plan, source.cartes);
    if (v.erreur) return json(400, { erreur: v.erreur });
    // Le fichier du depot designe les cartes par identifiant.
    const enIds = I.planVersIds(v.tableau, source.cartes);
    return json(200, { ok: true, fichier: FB.appliquer(publiee, enIds),
      resume: FB.resume(publiee.tableau, enIds) });
  }

  /* PUBLIER MET EN LIGNE, TOUT DE SUITE. Les corrections vont dans un calque
     que le site lit par-dessus cartes.json : elles sont visibles a la seconde,
     sans depot, sans CI, sans attendre que quelqu'un fusionne. Corriger une
     explication ne demande plus d'ecrire une ligne de code.

     CE QUI PASSE QUAND MEME PAR LE DEPOT. Le fichier cartes.json fabrique aussi
     la planche imprimee : un titre ou un verso corrige en ligne doit finir par
     y retourner, sinon le jeu de cartes et le site divergent en silence. D'ou
     l'action « telecharger », proposee tant que le calque n'est pas vide, et le
     nettoyage automatique le jour ou le depot rattrape (B.residu). */
  if (corps.action === "publier") {
    const brouillons = await lireBrouillons(s);
    if (!brouillons.length) return json(400, { erreur: "Aucune modification à publier." });

    const avant = await lirePublie(s, source);
    const parId = {};
    avant.forEach((b) => { parId[b.id] = b; });
    /* Le brouillon ECRASE le calque champ par champ, il ne le remplace pas :
       une carte dont on ne corrige aujourd'hui que le titre doit garder
       l'explication publiee la semaine derniere. */
    brouillons.forEach((b) => {
      parId[b.id] = Object.assign({}, parId[b.id] || { id: b.id }, sansCle(b));
    });
    const apres = B.residu(Object.keys(parId).map((k) => parId[k]), source.cartes);
    await s.setJSON(CLE_PUBLIE, { quand: Date.now(), cartes: apres.map(sansNumero) });
    // Les brouillons ont trouve leur place : les garder ferait publier deux fois.
    for (const b of brouillons) await s.delete(b._cle).catch(() => {});

    return json(200, { ok: true, enLigne: true,
      resume: B.resume(brouillons, source.cartes),
      publie: B.resume(apres, source.cartes) });
  }

  /* LE FICHIER COMPLET, POUR LE DEPOT. Separe de la publication : on met en
     ligne souvent, on replie dans le depot de temps en temps. */
  if (corps.action === "telecharger") {
    const publie = await lirePublie(s, source);
    const brouillons = await lireBrouillons(s);
    const tout = publie.concat(brouillons.map(sansCle));
    if (!tout.length) return json(400, { erreur: "Aucune modification à déposer." });
    return json(200, { ok: true, fichier: B.appliquer(source, tout),
      resume: B.resume(tout, source.cartes) });
  }

  /* RETIRER UNE CORRECTION DEJA EN LIGNE. Sans cela, une publication malheureuse
     ne se defait qu'en republiant le texte d'origine a la main. */
  if (corps.action === "depublier") {
    const id = I.idDeNumero(B.numeroDeCarte(corps.n, source.cartes), source.cartes);
    if (!id) return json(400, { erreur: "Carte inconnue." });
    const publie = await lirePublie(s, source);
    const reste = publie.filter((b) => b.id !== id);
    await s.setJSON(CLE_PUBLIE, { quand: Date.now(), cartes: reste.map(sansNumero) });
    return json(200, { ok: true, publie: B.resume(reste, source.cartes) });
  }

  if (corps.action === "enregistrer") {
    const n = B.numeroDeCarte(corps.n, source.cartes);
    const origine = n === null ? null : (source.cartes || []).find((c) => c.n === n) || null;
    const v = B.valider(corps, origine, Date.now());
    if (v.erreur) return json(400, { erreur: v.erreur });
    const id = origine.id;
    /* On FUSIONNE avec le brouillon deja en place : corriger le titre puis le
       verso, en deux fois, ne doit pas effacer la premiere correction. Et
       reecrire un champ comme l'original retire cette correction-la, sans
       toucher aux autres. */
    const existants = (await lireBrouillons(s)).filter((b) => b.id === id);
    const avant = existants.length ? sansCle(existants[0]) : null;
    const fusion = B.fusionner(avant, v);
    /* Un brouillon d'avant les identifiants (« brouillon:14 ») est remplace par
       sa forme courante : on efface l'ancienne cle pour ne pas le compter deux
       fois. */
    for (const b of existants) if (b._cle !== cle(id)) await s.delete(b._cle).catch(() => {});
    if (!fusion) await s.delete(cle(id)).catch(() => {});
    else await s.setJSON(cle(id), fusion);
    const brouillons = await lireBrouillons(s);
    return json(200, { ok: true, brouillon: fusion ? B.pourPage(fusion, source.cartes) : null,
      nombre: brouillons.length });
  }

  return json(400, { erreur: "Action inconnue." });
};
