/* OUTIL D'EDITION DES CARTES : lecture seule pour l'instant.

   On y parcourt les cartes au nouveau gabarit (assets/js/carte-rendu.js), on
   voit ce qui cloche (alertes) et on tire un PDF de verification
   (assets/js/planche.js). La modification et l'envoi d'une mise a jour
   viendront s'ajouter ici.

   Les donnees sont celles du depot : data/cartes.json et data/gabarit.json.
   C'est d'elles que sont fabriques le jeu imprime et les images du site. */
(function () {
  'use strict';
  var R = document.documentElement.dataset.racine || '../';
  var $ = function (id) { return document.getElementById(id); };
  var NOMS_ROLES = { bandeau: 'Bandeau', lisere: 'Liseré', accent: 'Accent', texte: 'Texte sur couleur', etiquette: 'Étiquette « Lot »' };
  var LARGEUR_APERCU = 460, LARGEUR_LISTE = 64, LARGEUR_MUR = 236;

  var cartes = [], gabarit = null, choix = null;
  var alertes = {};          // n -> [textes]

  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function carte(n) { return cartes.find(function (c) { return c.n === n; }); }
  function nomLot(c) { return c.lot == null ? 'Introduction' : 'Lot ' + c.lot; }

  Promise.all([
    fetch(R + 'data/cartes.json').then(function (r) { if (!r.ok) throw new Error('cartes.json'); return r.json(); }),
    fetch(R + 'data/gabarit.json').then(function (r) { if (!r.ok) throw new Error('gabarit.json'); return r.json(); })
  ]).then(function (res) {
    cartes = res[0].cartes.slice().sort(function (a, b) { return a.n - b.n; });
    gabarit = res[1];
    var demande = Number((location.hash.match(/^#carte-(\d+)$/) || [])[1]);
    choix = carte(demande) ? demande : (carte(1) ? 1 : cartes[0].n);
    brancher();
    rendreListe();
    rendreCarte();
    $('btn-pdf').disabled = false;
    return calculerAlertes();
  }).catch(function (e) {
    $('etat').textContent = 'Impossible de charger les cartes (' + e.message + ').';
  });

  /* LES ALERTES DE TOUT LE JEU, une carte apres l'autre : on les montre dans la
     liste, sans attendre qu'on ouvre chaque carte. */
  function calculerAlertes() {
    $('etat').textContent = 'Vérification des ' + cartes.length + ' cartes…';
    return cartes.reduce(function (p, c) {
      return p.then(function () {
        return CarteRendu.alertes(c, gabarit, R).then(function (a) { alertes[c.n] = a; });
      });
    }, Promise.resolve()).then(function () {
      var avec = cartes.filter(function (c) { return (alertes[c.n] || []).length; });
      $('etat').textContent = cartes.length + ' cartes · '
        + (avec.length ? avec.length + ' avec une alerte' : 'aucune alerte');
      document.documentElement.dataset.alertes = 'pretes';
      rendreListe();
      rendreAlertes();
    });
  }

  /* ---------- Une carte ---------- */
  function rendreListe() {
    var box = $('liste'); box.textContent = '';
    var groupes = [[null, 'Introduction'], [1, 'Lot 1'], [2, 'Lot 2'], [3, 'Lot 3'], [4, 'Lot 4'], [5, 'Lot 5']];
    groupes.forEach(function (g) {
      var membres = cartes.filter(function (c) { return c.lot === g[0]; });
      if (!membres.length) return;
      box.appendChild(el('h2', '', g[1]));
      var ul = el('ul');
      membres.forEach(function (c) {
        var li = el('li');
        var b = el('button', 'ed-item');
        b.type = 'button';
        b.dataset.n = c.n;
        if (c.n === choix) b.setAttribute('aria-current', 'true');
        var v = el('span', 'vignette');
        v.setAttribute('aria-hidden', 'true');
        CarteRendu.dans(v, c, gabarit, 'recto', LARGEUR_LISTE, R);
        b.appendChild(v);
        b.appendChild(el('span', 'nom', c.n + '. ' + c.titre));
        if ((alertes[c.n] || []).length) {
          var m = el('span', 'marque');
          m.title = alertes[c.n].join(' · ');
          b.appendChild(m);
          b.appendChild(el('span', 'visuellement-cache', ' (alerte)'));
        }
        b.addEventListener('click', function () { choisir(c.n); });
        li.appendChild(b);
        ul.appendChild(li);
      });
      box.appendChild(ul);
    });
  }

  function choisir(n) {
    choix = n;
    history.replaceState(null, '', '#carte-' + n);
    document.querySelectorAll('.ed-item').forEach(function (b) {
      if (Number(b.dataset.n) === n) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    rendreCarte();
  }

  function rendreCarte() {
    var c = carte(choix);
    if (!c) return;
    var r = CarteRendu.dans($('apercu-recto'), c, gabarit, 'recto', LARGEUR_APERCU, R);
    var v = CarteRendu.dans($('apercu-verso'), c, gabarit, 'verso', LARGEUR_APERCU, R);
    Promise.all([r.pret, v.pret]).then(function (l) {
      if (choix !== c.n) return;
      var tout = l[0].concat(l[1]);
      alertes[c.n] = tout.filter(function (a, i) { return tout.indexOf(a) === i; });
      rendreAlertes();
      // La taille du verso, ajustee pour tenir : une information, pas une alerte.
      var taille = Number(v.carte.dataset.tailleVerso);
      var dl = $('fiche');
      dl.appendChild(el('dt', '', 'Taille du verso'));
      dl.appendChild(el('dd', '', String(taille).replace('.', ',') + ' pt'
        + (taille < (gabarit.tailleTexte || 15) ? ' (réduite pour tenir sur la carte)' : '')));
    });
    rendreFiche(c);
  }

  function rendreAlertes() {
    var ul = $('alertes'); ul.textContent = '';
    var a = alertes[choix];
    if (!a) return;
    if (!a.length) { ul.appendChild(el('li', 'ok', 'Rien à signaler.')); return; }
    a.forEach(function (t) { ul.appendChild(el('li', '', t)); });
  }

  function rendreFiche(c) {
    $('fiche-titre').textContent = c.n + '. ' + c.titre;
    var dl = $('fiche'); dl.textContent = '';
    var ligne = function (dt, dd) { dl.appendChild(el('dt', '', dt)); dl.appendChild(el('dd', '', dd)); };
    var i = c.illustration || {};
    var cad = c.cadrage || {};
    ligne('Numéro', String(c.n));
    ligne('Lot', nomLot(c));
    ligne('Identifiant', c.id);
    ligne('Illustration', i.source ? i.source + (i.largeur ? ' · ' + i.largeur + ' × ' + i.hauteur + ' px' : '') : 'aucune');
    ligne('Cadrage', [
      cad.mode === 'sous-bandeau' ? 'sous le bandeau' : 'toute la carte',
      cad.ajustement === 'contain' ? 'image entière' : 'remplir',
      'taille ' + String(cad.echelle != null ? cad.echelle : 1).replace('.', ','),
      (cad.decalage && (cad.decalage.x || cad.decalage.y)) ? 'décalée de ' + cad.decalage.x + ' / ' + cad.decalage.y + ' mm' : 'centrée'
    ].join(' · '));
    ligne('Verso', (c.verso || []).join('\n\n'));
  }

  /* ---------- Toutes les cartes ---------- */
  function vue(nom) {
    ['cartes', 'toutes'].forEach(function (k) {
      $('onglet-' + k).setAttribute('aria-pressed', String(k === nom));
      $('vue-' + k).hidden = k !== nom;
    });
    if (nom === 'toutes') { rendrePalettes(); rendreMur(); } else rendreCarte();
  }

  function rendrePalettes() {
    var box = $('palettes'); box.textContent = '';
    Object.keys(gabarit.lots).forEach(function (k) {
      var p = gabarit.lots[k];
      var d = el('div', 'palette');
      d.appendChild(el('h3', '', p.nom + (k === '1' ? ' (et carte d’introduction)' : '')));
      var ul = el('ul');
      Object.keys(NOMS_ROLES).forEach(function (r) {
        var li = el('li');
        var pastille = el('span', 'pastille');
        pastille.style.setProperty('background', p[r]);
        li.appendChild(pastille);
        li.appendChild(el('span', '', NOMS_ROLES[r]));
        li.appendChild(el('code', '', p[r]));
        li.title = (gabarit.roles && gabarit.roles[r]) || '';
        ul.appendChild(li);
      });
      d.appendChild(ul);
      box.appendChild(d);
    });
  }

  function rendreMur() {
    var mur = $('mur'); mur.textContent = '';
    var face = $('mur-verso').checked ? 'verso' : 'recto';
    cartes.forEach(function (c) {
      var b = el('button', 'ed-mur-carte');
      b.type = 'button';
      b.setAttribute('aria-label', c.n + '. ' + c.titre + ((alertes[c.n] || []).length ? ' (alerte)' : ''));
      if ((alertes[c.n] || []).length) b.classList.add('a-alerte');
      var v = el('span');
      v.setAttribute('aria-hidden', 'true');
      CarteRendu.dans(v, c, gabarit, face, LARGEUR_MUR, R);
      b.appendChild(v);
      b.addEventListener('click', function () { vue('cartes'); choisir(c.n); });
      mur.appendChild(b);
    });
    var avec = cartes.filter(function (c) { return (alertes[c.n] || []).length; });
    $('mur-bilan').textContent = avec.length ? 'Cartes avec une alerte : ' + avec.map(function (c) { return c.n; }).join(', ') : '';
  }

  /* ---------- PDF de verification ---------- */
  function rendreFeuilles() {
    var quoi = document.querySelector('input[name=imp-quoi]:checked').value;
    var jeu = quoi === 'carte' ? [carte(choix)] : cartes;
    $('imp-imprimer').disabled = true;
    return Planche.poser($('feuilles'), jeu, gabarit, { quoi: quoi, racine: R }).then(function () {
      $('imp-imprimer').disabled = false;
    });
  }

  function brancher() {
    $('onglet-cartes').addEventListener('click', function () { vue('cartes'); });
    $('onglet-toutes').addEventListener('click', function () { vue('toutes'); });
    $('mur-verso').addEventListener('change', rendreMur);

    var imp = $('vue-impression');
    $('btn-pdf').addEventListener('click', function () {
      imp.hidden = false;
      document.body.classList.add('impression-ouverte');
      rendreFeuilles();
      $('imp-fermer').focus();
    });
    $('imp-fermer').addEventListener('click', function () {
      imp.hidden = true;
      document.body.classList.remove('impression-ouverte');
      $('feuilles').textContent = '';
      $('btn-pdf').focus();
    });
    document.querySelectorAll('input[name=imp-quoi]').forEach(function (r) { r.addEventListener('change', rendreFeuilles); });
    $('imp-imprimer').addEventListener('click', function () { window.print(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !imp.hidden) $('imp-fermer').click();
    });
  }
})();
