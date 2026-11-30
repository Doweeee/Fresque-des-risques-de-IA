/* IDENTITE D'UNE CARTE : un identifiant fixe, distinct de son numero.

   POURQUOI. Le numero imprime sur une carte (`n`) change : on insere une carte,
   on en retire une, on reordonne un lot. Tant que tout ce qui designe une carte
   le faisait par son numero, renumeroter rangeait en silence les retours des
   animateur·ices, les corrections publiees et les fleches de la fresque de
   reference sous une AUTRE carte. Rien ne cassait bruyamment : on lisait le
   retour sur « Deepfake » sous « Manque de fiabilite ».

   LA REGLE. Tout ce qui est STOCKE (fichiers du depot, magasins Netlify Blobs)
   designe une carte par son `id`, qui ne change jamais. Le numero ne sert qu'a
   l'affichage et aux echanges avec les pages, qui le traduisent a la frontiere
   grace a cartes.json, la source unique.

   LES DONNEES D'AVANT. Ce qui a ete stocke avant l'arrivee des identifiants
   porte un numero. On le lit avec la numerotation de CE JOUR-LA
   (`NUMEROTATION_INITIALE`), figee ici, et non avec la numerotation courante :
   apres une renumerotation, la seconde se tromperait. Cette table ne se
   modifie donc jamais, meme quand les cartes changent de numero.

   Module pur (aucune I/O), comme les autres regles de serveur/src/. */
"use strict";

/* Numero -> identifiant, tel qu'au moment ou les identifiants sont apparus
   (39 cartes, 0..38). NE JAMAIS MODIFIER : voir plus haut. */
var NUMEROTATION_INITIALE = Object.freeze({
  0: "intro",
  1: "modele-ia",
  2: "donnees-entrainement",
  3: "amelioration-capacites",
  4: "automatisation-travail",
  5: "ia-cultivee",
  6: "boite-noire",
  7: "autonomie",
  8: "generation-images",
  9: "recommandation-contenus",
  10: "robotique",
  11: "generation-texte-code",
  12: "strategies-recurrentes",
  13: "capacites-emergentes",
  14: "deepfake",
  15: "manque-fiabilite",
  16: "impact-environnemental",
  17: "affaiblissement-competences",
  18: "sante-mentale",
  19: "biais-discriminations",
  20: "usage-malveillant",
  21: "cyberattaques",
  22: "mesalignement",
  23: "risques-systemiques",
  24: "deluge-contenus",
  25: "bioterrorisme",
  26: "tromperie-strategique",
  27: "controle-oppression",
  28: "armes-letales-autonomes",
  29: "agi",
  30: "course-en-avant",
  31: "risques-existentiels",
  32: "perte-controle",
  33: "superintelligence",
  34: "recherche-securite",
  35: "lignes-rouges",
  36: "moratoire-international",
  37: "supervision-democratique",
  38: "evaluations-independantes"
});

/* Un identifiant : minuscules, chiffres, tirets, 40 caracteres au plus. Il
   finit dans des cles de magasin et des noms de fichiers d'images. Il contient
   au moins une LETTRE : un identifiant fait de chiffres se confondrait avec un
   ancien numero de carte (voir idStocke). */
var FORME_ID = /^(?=[a-z0-9-]*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/;
function idValide(v) { return typeof v === "string" && v.length <= 40 && FORME_ID.test(v); }

/* Les deux tables d'un jeu de cartes. On les recalcule a chaque appel : 39
   cartes, c'est negligeable, et aucun cache ne peut alors survivre a un
   changement de cartes.json. */
function index(cartes) {
  var parN = {}, parId = {};
  (cartes || []).forEach(function (c) {
    if (!c) return;
    if (c.n != null) parN[c.n] = c;
    if (c.id) parId[c.id] = c;
  });
  return { parN: parN, parId: parId };
}

/* Les numeros des cartes JOUABLES (hors carte d'introduction), tries. */
function jouables(cartes) {
  return (cartes || []).filter(function (c) { return c && !c.intro; })
    .map(function (c) { return c.n; })
    .sort(function (a, b) { return a - b; });
}

function entier(v) {
  if (v === null || v === undefined || v === "") return null;
  var n = typeof v === "number" ? v : Number(String(v).trim());
  return (isFinite(n) && Math.floor(n) === n) ? n : null;
}

/* Numero COURANT -> identifiant (pour ce qui arrive d'une page). */
function idDeNumero(n, cartes) {
  var k = entier(n);
  if (k === null) return null;
  var c = index(cartes).parN[k];
  return c && c.id ? c.id : null;
}

/* Identifiant -> numero COURANT (pour ce qu'on renvoie a une page). null si la
   carte n'existe plus. */
function numeroDeId(id, cartes) {
  var c = index(cartes).parId[id];
  return c ? c.n : null;
}

/* UNE REFERENCE STOCKEE, quelle que soit son epoque, vers un identifiant.
   - une chaine : c'est deja un identifiant ;
   - un nombre (ou une chaine de chiffres) : un numero d'AVANT les identifiants,
     lu avec la numerotation initiale. */
function idStocke(ref) {
  if (typeof ref === "string" && !/^\d+$/.test(ref)) return idValide(ref) ? ref : null;
  var k = entier(ref);
  if (k === null) return null;
  return NUMEROTATION_INITIALE[k] || null;
}

/* L'identifiant d'un enregistrement stocke : son `id` s'il en a un, sinon son
   ancien `n`. */
function idEnregistrement(rec) {
  if (!rec) return null;
  if (rec.id) return idStocke(rec.id);
  return idStocke(rec.n);
}

/* --- Les plans de fresque ({cartes:[{n|id,x,y}], fleches:[{de,vers}]}) ----- */

/* D'une page (numeros courants) vers le stockage (identifiants). Une carte
   inconnue est laissee telle quelle : la validation la refusera, avec un
   message, plutot que de la faire disparaitre sans rien dire. */
function planVersIds(tableau, cartes) {
  if (!tableau) return tableau;
  var t = Object.assign({}, tableau);
  t.cartes = (tableau.cartes || []).map(function (c) {
    var o = Object.assign({}, c);
    var id = idDeNumero(c.n, cartes);
    if (id) { delete o.n; o = Object.assign({ id: id }, o); }
    return o;
  });
  t.fleches = (tableau.fleches || []).map(function (f) {
    var o = Object.assign({}, f);
    var de = idDeNumero(f.de, cartes), vers = idDeNumero(f.vers, cartes);
    if (de) o.de = de;
    if (vers) o.vers = vers;
    return o;
  });
  return t;
}

/* Du stockage (identifiants, ou anciens numeros) vers une page (numeros
   courants). Une carte retiree du jeu disparait du plan, et les fleches qui la
   touchaient avec elle : une fleche vers une carte absente ne se dessine pas. */
function planVersNumeros(tableau, cartes) {
  if (!tableau) return tableau;
  var ix = index(cartes);
  var num = function (ref) { var id = idStocke(ref); var c = id && ix.parId[id]; return c ? c.n : null; };
  var t = Object.assign({}, tableau);
  t.cartes = [];
  (tableau.cartes || []).forEach(function (c) {
    var n = num(c.id != null ? c.id : c.n);
    if (n === null) return;
    var o = Object.assign({}, c);
    delete o.id;
    t.cartes.push(Object.assign({ n: n }, o, { n: n }));
  });
  t.fleches = [];
  (tableau.fleches || []).forEach(function (f) {
    var de = num(f.de), vers = num(f.vers);
    if (de === null || vers === null) return;
    t.fleches.push(Object.assign({}, f, { de: de, vers: vers }));
  });
  return t;
}

/* Un plan stocke, normalise en identifiants quelle que soit son epoque. Sert a
   comparer deux plans (l'un ancien, l'autre recent) sans faux ecart. */
function planEnIds(tableau) {
  if (!tableau) return tableau;
  var t = Object.assign({}, tableau);
  t.cartes = (tableau.cartes || []).map(function (c) {
    var o = Object.assign({}, c);
    var id = idStocke(c.id != null ? c.id : c.n);
    delete o.n;
    return Object.assign({ id: id }, o, { id: id });
  });
  t.fleches = (tableau.fleches || []).map(function (f) {
    return Object.assign({}, f, { de: idStocke(f.de), vers: idStocke(f.vers) });
  });
  return t;
}

module.exports = {
  NUMEROTATION_INITIALE: NUMEROTATION_INITIALE,
  idValide: idValide, index: index, jouables: jouables,
  idDeNumero: idDeNumero, numeroDeId: numeroDeId,
  idStocke: idStocke, idEnregistrement: idEnregistrement,
  planVersIds: planVersIds, planVersNumeros: planVersNumeros, planEnIds: planEnIds
};
