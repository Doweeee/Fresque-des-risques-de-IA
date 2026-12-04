/* Retours des animateur·ices : logique PURE (aucune I/O).
   La persistance (Netlify Blobs) est branchee par-dessus dans
   netlify/functions/commentaires.js, comme regles.js pour les sessions.
   On teste ici la decision, pas le stockage.

   LES CARTES SONT DESIGNEES PAR LEUR IDENTIFIANT FIXE dans ce qui est stocke,
   et par leur numero dans ce qu'echangent les pages (voir identites.js). Un
   retour depose sur « la carte 14 » est range sous « deepfake » : si la carte
   change de numero, le retour la suit. Les retours d'avant les identifiants
   portent un numero, lu avec la numerotation de l'epoque.

   Le jeu de cartes est passe en argument (la fonction le lit sur le disque) ;
   a defaut, on prend celui du depot. */
"use strict";
var I = require("./identites.js");

var MAX_TEXTE = 2000, MAX_NOM = 40, MAX_EMAIL = 120, MAX_SUJET = 20;
var MIN_TEXTE = 3;
/* « atelier » a ete ajoute a la demande des animateur·ices : le formulaire
   recueillait des retours sur le JEU, alors que le plus utile apres une seance
   est le deroulement de l'ATELIER lui-meme. Sans cette valeur, le choix serait
   accepte par la page puis range sous « autre » par le serveur, et la
   distinction se perdrait en silence. */
var SUJETS = ["carte", "atelier", "jeu", "deroule", "reference", "autre"];

function jeu(cartes) { return cartes || require("../../site/data/cartes.json").cartes; }
function tronque(v, n) { return String(v == null ? "" : v).slice(0, n).trim(); }

/* Un numero n'est retenu que s'il designe une carte JOUABLE. Un retour range
   sous une carte inexistante se retrouverait sous une cle qu'aucune pastille
   ne peut afficher : autant le traiter comme s'il n'y avait pas de numero.
   Rend l'IDENTIFIANT de la carte, ou null. */
function carteDeNumero(v, cartes) {
  if (typeof v !== "number" || !isFinite(v) || Math.floor(v) !== v) return null;
  if (I.jouables(cartes).indexOf(v) === -1) return null;
  return I.idDeNumero(v, cartes);
}

/* Valide un retour et renvoie soit { erreur }, soit { retour } pret a stocker.
   `now` est injecte pour que les tests soient deterministes. */
function valider(corps, now, cartes) {
  corps = corps || {};
  cartes = jeu(cartes);
  var texte = tronque(corps.texte, MAX_TEXTE);
  if (texte.length < MIN_TEXTE) {
    return { erreur: "Écrivez votre retour avant d’envoyer." };
  }

  var sujet = tronque(corps.sujet, MAX_SUJET);
  if (SUJETS.indexOf(sujet) === -1) sujet = "autre";

  // Un numero de carte n'est retenu que s'il designe une carte jouable. Un
  // retour sur une carte inexistante serait rangé sous une cle qu'aucune
  // pastille ne pourrait afficher : il vaut mieux le traiter comme general.
  var carte = carteDeNumero(corps.carte, cartes);
  if (carte !== null) sujet = "carte";
  else if (sujet === "carte") sujet = "autre";

  /* « CA CONCERNE LE LIEN AVEC LA CARTE X ». Facultatif. Un retour du genre
     « cette carte devrait pointer vers l'autre » est inexploitable tant qu'on
     ne sait pas de quelle autre il s'agit. Deux garde-fous : le champ n'a de
     sens que sur un retour qui vise DEJA une carte, et une carte ne peut pas
     etre liee a elle-meme. Dans les deux cas on efface plutot que refuser :
     le texte du retour vaut mieux qu'un envoi rejete. */
  var lien = carteDeNumero(corps.lien, cartes);
  if (carte === null || lien === carte) lien = null;

  /* « QU'EST-CE QUI POSE PROBLEME DANS CE LIEN ? » Facultatif, et sans valeur
     hors d'un lien : savoir qu'une fleche gene n'apprend rien tant qu'on ne
     sait pas en quoi. On l'efface donc avec le lien plutot que de garder un
     texte orphelin, impossible a rattacher a quoi que ce soit. */
  var lienTexte = lien === null ? "" : tronque(corps.lienTexte, MAX_TEXTE);

  var email = tronque(corps.email, MAX_EMAIL);
  // Une adresse manifestement fausse est effacee plutot que refusee : le
  // retour compte davantage que la possibilite de repondre.
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) email = "";

  return {
    retour: {
      sujet: sujet,
      carte: carte,
      lien: lien,
      lienTexte: lienTexte,
      texte: texte,
      nom: tronque(corps.nom, MAX_NOM),
      email: email,
      date: now,
      // Visible tout de suite, mais grise tant qu'il n'est pas relu : un
      // retour retenu dans une file d'attente que personne n'ouvre est un
      // retour perdu, et les autres animateurs profitent du signalement des
      // l'instant ou il est fait.
      valide: false
    }
  };
}

/* Ce qu'on expose a tout le monde. L'adresse e-mail n'en fait jamais partie :
   elle sert a repondre, pas a etre publiee.

   La carte est rendue par son numero COURANT, que les pages savent afficher.
   Une carte retiree du jeu depuis rend null : le retour reste lisible, comme un
   retour general, et `carteRetiree` dit de quelle carte il parlait. */
function public_(retour, cle_, cartes) {
  cartes = jeu(cartes);
  var id = retour.carte == null ? null : I.idStocke(retour.carte);
  var n = id ? I.numeroDeId(id, cartes) : null;
  var idLien = retour.lien == null ? null : I.idStocke(retour.lien);
  var nLien = idLien ? I.numeroDeId(idLien, cartes) : null;
  var out = {
    cle: cle_,
    sujet: retour.sujet,
    carte: n,
    carteId: n === null ? null : id,
    /* Le lien etait ENREGISTRE mais jamais rendu : le moderateur ne pouvait pas
       savoir de quelle fleche on lui parlait, alors que la personne avait pris
       la peine de la designer. */
    lien: n === null ? null : nLien,
    lienTexte: retour.lienTexte || "",
    texte: retour.texte,
    nom: retour.nom,
    date: retour.date,
    valide: !!retour.valide,
    /* « PRIS EN COMPTE » : la correction est faite, le retour reste lisible.
       Le supprimer effacerait la trace de ce qui a conduit a la correction, et
       un autre animateur signalerait la meme chose six mois plus tard. */
    traite: !!retour.traite
  };
  if (id && n === null) out.carteRetiree = id;
  return out;
}

/* Cle de rangement. Elle porte l'identifiant de la carte pour que le comptage
   par carte se fasse sur la liste des cles, sans relire chaque retour. Les
   retours d'avant les identifiants gardent leur cle a numero : on ne renomme
   rien dans le magasin, on sait lire les deux. */
function cle(retour, id) {
  return retour.carte === null
    ? "general:" + retour.sujet + ":" + id
    : "carte:" + retour.carte + ":" + id;
}

/* Compte les retours par carte a partir des seules cles. Le compte est rendu
   par numero COURANT : c'est ce qu'affichent les pastilles. */
function compter(cles, cartes) {
  cartes = jeu(cartes);
  var compte = {};
  (cles || []).forEach(function (k) {
    var m = /^carte:([a-z0-9-]+):/.exec(k);
    if (!m) return;
    var id = I.idStocke(m[1]);
    var n = id ? I.numeroDeId(id, cartes) : null;
    if (n !== null) compte[n] = (compte[n] || 0) + 1;
  });
  return compte;
}

/* Une cle de retour, telle que `cle()` la fabrique (ou la fabriquait, avec un
   numero, avant les identifiants). On la verifie avant toute action de
   moderation : sans cela, une cle forgee pourrait designer n'importe quel
   objet du magasin. */
function cleValide(k) {
  return typeof k === "string"
    && (/^carte:(?:\d{1,2}|(?=[a-z0-9-]*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*):[a-z0-9]{1,24}$/.test(k)
      || /^general:[a-z]{1,20}:[a-z0-9]{1,24}$/.test(k));
}

module.exports = {
  SUJETS, MAX_TEXTE,
  valider, cle, cleValide, compter, public: public_
};
