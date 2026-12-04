/* LE JEU DE CARTES : regles PURES (aucune I/O), partagees par le validateur
   (scripts/valider-cartes.mjs), la fonction d'envoi de l'outil d'edition
   (netlify/functions/edition.js) et les tests.

   Une seule definition de ce qu'est un jeu valide : la CI, le serveur et
   l'outil ne peuvent donc pas diverger. */
"use strict";
var I = require("./identites.js");

var MIN_CARTES = 10, MAX_CARTES = 100;
var LOTS = [1, 2, 3, 4, 5];
var ROLES = ["bandeau", "lisere", "accent", "texte", "etiquette"];
var MAX_TITRE = 120, MAX_PARA = 2000, MAX_PARAS = 12;
var COULEUR = /^#[0-9a-fA-F]{6}$/;
var SOURCE = /^[a-z0-9-]+\.(png|jpg|webp)$/;
var WEB = /^assets\/img\/illustrations\/[a-z0-9-]+-[0-9a-f]{10}\.webp$/;

/* --- Validation d'un cartes.json ----------------------------------------- */

/* Rend la liste des erreurs (vide si le jeu est valide). Ne regarde PAS le
   disque : l'existence des fichiers est verifiee par qui y a acces. */
function valider(fichier) {
  var erreurs = [];
  var cartes = fichier && Array.isArray(fichier.cartes) ? fichier.cartes : null;
  if (!cartes) return ["Le fichier ne contient pas de liste de cartes."];
  var N = cartes.length;
  if (N < MIN_CARTES || N > MAX_CARTES) erreurs.push("Nombre de cartes hors bornes (" + MIN_CARTES + " a " + MAX_CARTES + ") : " + N + ".");

  var vus = {}, ids = {}, parLot = {}, intros = 0;
  LOTS.forEach(function (l) { parLot[l] = 0; });
  cartes.forEach(function (c) {
    c = c || {};
    var nom = "Carte " + c.n;
    if (!Number.isInteger(c.n) || c.n < 0 || c.n >= N) erreurs.push("Numero invalide (attendu 0 a " + (N - 1) + ") : " + JSON.stringify(c.n) + ".");
    if (vus[c.n]) erreurs.push("Numero de carte en double : " + c.n + ".");
    vus[c.n] = true;

    if (!I.idValide(c.id)) erreurs.push(nom + " : identifiant absent ou mal forme : " + JSON.stringify(c.id) + ".");
    else if (ids[c.id] !== undefined) erreurs.push(nom + " : identifiant « " + c.id + " » deja porte par la carte " + ids[c.id] + ".");
    else ids[c.id] = c.n;

    if (c.intro === true) {
      intros++;
      if (c.n !== 0) erreurs.push(nom + " : la carte d'introduction doit porter le numero 0.");
      if (c.lot !== null) erreurs.push(nom + " : la carte d'introduction n'a pas de lot.");
    } else if (LOTS.indexOf(c.lot) === -1) {
      erreurs.push(nom + " : lot hors de 1..5 : " + JSON.stringify(c.lot) + ".");
    } else parLot[c.lot]++;

    if (typeof c.titre !== "string" || !c.titre.trim()) erreurs.push(nom + " : titre manquant.");
    else if (c.titre.length > MAX_TITRE) erreurs.push(nom + " : titre trop long.");
    if (!Array.isArray(c.verso) || !c.verso.length || c.verso.some(function (p) { return typeof p !== "string" || !p.trim(); })) {
      erreurs.push(nom + " : verso manquant ou paragraphe vide.");
    } else if (c.verso.length > MAX_PARAS || c.verso.some(function (p) { return p.length > MAX_PARA; })) {
      erreurs.push(nom + " : verso trop long.");
    }
    /* `explication` est FACULTATIF ; s'il est la, il a la forme de `verso`,
       sinon l'espace animateur-ices afficherait un bloc vide. */
    if (c.explication !== undefined && (!Array.isArray(c.explication) || !c.explication.length
      || c.explication.some(function (p) { return typeof p !== "string" || !p.trim(); }))) {
      erreurs.push(nom + " : explication presente mais vide ou mal formee.");
    }

    var il = c.illustration;
    if (!il || typeof il.source !== "string" || !SOURCE.test(il.source)) {
      erreurs.push(nom + " : illustration.source absente ou mal nommee (attendu « identifiant.png|jpg|webp »).");
    } else {
      if (!Number.isInteger(il.largeur) || il.largeur < 1 || !Number.isInteger(il.hauteur) || il.hauteur < 1) erreurs.push(nom + " : dimensions de l'illustration absentes.");
      if (typeof il.web !== "string" || !WEB.test(il.web)) erreurs.push(nom + " : version web de l'illustration absente ou mal nommee.");
    }
    var cad = c.cadrage;
    if (!cad || ["plein", "sous-bandeau"].indexOf(cad.mode) === -1 || ["cover", "contain"].indexOf(cad.ajustement) === -1
      || typeof cad.echelle !== "number" || !(cad.echelle >= 0.1 && cad.echelle <= 5)
      || !cad.decalage || typeof cad.decalage.x !== "number" || typeof cad.decalage.y !== "number"
      || Math.abs(cad.decalage.x) > 150 || Math.abs(cad.decalage.y) > 150
      || (cad.fond !== undefined && !COULEUR.test(cad.fond))) {
      erreurs.push(nom + " : cadrage invalide : " + JSON.stringify(cad) + ".");
    }
  });
  for (var i = 0; i < N; i++) if (!vus[i]) erreurs.push("Numero de carte manquant : " + i + " (les numeros se suivent de 0 a " + (N - 1) + ").");
  if (intros !== 1) erreurs.push("Il faut exactement une carte d'introduction, trouve " + intros + ".");
  LOTS.forEach(function (l) { if (!parLot[l]) erreurs.push("Le lot " + l + " ne contient aucune carte."); });
  return erreurs;
}

/* --- Validation d'un gabarit.json ---------------------------------------- */

function validerGabarit(g) {
  var erreurs = [];
  if (!g || typeof g !== "object") return ["Gabarit illisible."];
  var tailles = [["tailleTitre", 12, 40], ["tailleTitreMin", 10, 40], ["tailleTexte", 8, 30], ["tailleTexteMin", 6, 30]];
  tailles.forEach(function (t) {
    if (typeof g[t[0]] !== "number" || g[t[0]] < t[1] || g[t[0]] > t[2]) erreurs.push("Taille « " + t[0] + " » invalide.");
  });
  if (!(g.tailleTitreMin <= g.tailleTitre)) erreurs.push("La taille minimale du titre depasse sa taille normale.");
  if (!(g.tailleTexteMin <= g.tailleTexte)) erreurs.push("La taille minimale du verso depasse sa taille normale.");
  var lots = g.lots || {};
  LOTS.forEach(function (l) {
    var p = lots[String(l)];
    if (!p) { erreurs.push("Couleurs du lot " + l + " absentes."); return; }
    ROLES.forEach(function (r) { if (!COULEUR.test(p[r] || "")) erreurs.push("Lot " + l + " : couleur « " + r + " » invalide."); });
  });
  Object.keys(lots).forEach(function (k) { if (LOTS.indexOf(Number(k)) === -1) erreurs.push("Lot inconnu dans le gabarit : " + k + "."); });
  return erreurs;
}

/* --- Identifiant d'une nouvelle carte ------------------------------------ */

/* Tire un identifiant du titre : « Bulle speculative » -> « bulle-speculative ».
   Jamais un identifiant deja pris, NI un identifiant ayant appartenu a une
   carte d'avant (numerotation initiale) : des retours anciens le designent
   encore, et ils passeraient sur la nouvelle carte. */
function nouvelId(titre, cartes) {
  var base = String(titre || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").split("-").filter(Boolean).slice(0, 5).join("-");
  if (!base || !/[a-z]/.test(base)) base = "carte";
  base = base.slice(0, 32).replace(/-+$/, "");
  var pris = {};
  (cartes || []).forEach(function (c) { if (c && c.id) pris[c.id] = true; });
  Object.keys(I.NUMEROTATION_INITIALE).forEach(function (k) { pris[I.NUMEROTATION_INITIALE[k]] = true; });
  var id = base, k = 2;
  while (pris[id]) id = base + "-" + (k++);
  return id;
}

/* --- La fresque de reference suit les cartes ajoutees ou retirees -------- */

/* Une carte retiree quitte le plan, avec ses fleches. Une carte ajoutee ne
   peut pas etre placee automatiquement (sa place est un choix) : elle est
   notee dans `aPlacer`, que les tests acceptent et que l'outil de l'espace
   animateur-ices montre comme « a placer ». */
function ajusterReference(ref, cartesApres) {
  var ids = {}, jouables = {};
  (cartesApres || []).forEach(function (c) { ids[c.id] = true; if (!c.intro) jouables[c.id] = true; });
  var t = ref.tableau || {};
  var cartes = (t.cartes || []).filter(function (c) { return jouables[c.id]; });
  var places = {};
  cartes.forEach(function (c) { places[c.id] = true; });
  var fleches = (t.fleches || []).filter(function (f) { return places[f.de] && places[f.vers]; });
  var aPlacer = Object.keys(jouables).filter(function (id) { return !places[id]; }).sort();
  var sortie = Object.assign({}, ref, { tableau: Object.assign({}, t, { cartes: cartes, fleches: fleches }) });
  if (aPlacer.length) sortie.aPlacer = aPlacer; else delete sortie.aPlacer;
  return sortie;
}

/* --- Ce qui change, en mots simples -------------------------------------- */

function egal(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/* Pour la PR et pour l'outil : une ligne par changement, carte par carte. */
function resume(avant, apres, gabAvant, gabApres) {
  var lignes = [], decalees = [];
  var A = {}, P = {};
  ((avant && avant.cartes) || []).forEach(function (c) { A[c.id] = c; });
  ((apres && apres.cartes) || []).forEach(function (c) { P[c.id] = c; });
  ((apres && apres.cartes) || []).slice().sort(function (x, y) { return x.n - y.n; }).forEach(function (c) {
    var o = A[c.id];
    if (!o) { lignes.push("Carte ajoutée : " + c.n + ". « " + c.titre + " » (lot " + c.lot + ")"); return; }
    var d = [];
    if (o.n !== c.n) d.push("numéro " + o.n + " → " + c.n);
    /* Une carte qui ne change QUE de numero (decalee par un ajout ou un
       retrait) tient sur une ligne commune : sinon retirer une carte en
       donnerait trente. */
    var seulNumero = o.n !== c.n && o.lot === c.lot && o.titre === c.titre && egal(o.verso, c.verso)
      && egal((o.illustration || {}).web, (c.illustration || {}).web) && egal(o.cadrage, c.cadrage);
    if (seulNumero) { decalees.push(o.n + " → " + c.n); return; }
    if (o.lot !== c.lot) d.push("lot " + o.lot + " → " + c.lot);
    if (o.titre !== c.titre) d.push("titre « " + o.titre + " » → « " + c.titre + " »");
    if (!egal(o.verso, c.verso)) d.push("texte du verso");
    if (!egal((o.illustration || {}).web, (c.illustration || {}).web)) d.push("illustration remplacée");
    if (!egal(o.cadrage, c.cadrage)) d.push("cadrage de l'illustration");
    if (d.length) lignes.push("Carte " + c.n + " « " + c.titre + " » : " + d.join(", "));
  });
  Object.keys(A).forEach(function (id) {
    if (!P[id]) lignes.push("Carte retirée : " + A[id].n + ". « " + A[id].titre + " »");
  });
  if (decalees.length) lignes.push("Numéros changés (" + decalees.length + " cartes) : " + decalees.join(", "));
  if (gabAvant && gabApres) {
    LOTS.forEach(function (l) {
      var a = (gabAvant.lots || {})[l] || {}, b = (gabApres.lots || {})[l] || {};
      var r = ROLES.filter(function (k) { return a[k] !== b[k]; });
      if (r.length) lignes.push("Couleurs du lot " + l + " : " + r.join(", "));
    });
    ["tailleTitre", "tailleTitreMin", "tailleTexte", "tailleTexteMin"].forEach(function (k) {
      if (gabAvant[k] !== gabApres[k]) lignes.push("Gabarit : " + k + " " + gabAvant[k] + " → " + gabApres[k]);
    });
  }
  return lignes;
}

module.exports = {
  MIN_CARTES: MIN_CARTES, MAX_CARTES: MAX_CARTES, LOTS: LOTS, ROLES: ROLES,
  valider: valider, validerGabarit: validerGabarit, nouvelId: nouvelId,
  ajusterReference: ajusterReference, resume: resume
};
