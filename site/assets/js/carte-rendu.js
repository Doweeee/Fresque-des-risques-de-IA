/* RENDU D'UNE CARTE : une carte de cartes.json + les reglages de gabarit.json
   donnent un recto et un verso, en millimetres (voir assets/css/carte.css).

   UNE SEULE FACON DE DESSINER UNE CARTE. L'outil d'edition, la planche
   d'impression et les images du site passent tous par ici : ce qu'on regle a
   l'ecran est ce qui s'imprime.

   Aucun attribut `style` n'est ecrit : la politique de securite du site les
   refuse. Les valeurs passent par element.style.setProperty, qu'elle autorise.

   Le module ne charge rien : on lui donne les donnees, il rend des elements. */
(function () {
  'use strict';
  var MM = 96 / 25.4; // pixels CSS par millimetre
  var LARGEUR_MM = 148, HAUTEUR_MM = 105;

  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  /* Apostrophe typographique, comme dans l'essai InDesign. Les donnees gardent
     l'apostrophe droite, plus simple a taper. */
  function typo(s) { return String(s || '').replace(/'/g, '’'); }

  /* La palette d'une carte. La carte d'introduction n'a pas de lot : elle prend
     les couleurs du lot 1, sans copie a tenir a jour. */
  function palette(carte, gabarit) {
    var lots = (gabarit && gabarit.lots) || {};
    return lots[carte.lot == null ? '1' : String(carte.lot)] || lots['1'] || {};
  }
  function poserCouleurs(e, carte, gabarit) {
    var p = palette(carte, gabarit);
    ['bandeau', 'lisere', 'accent', 'texte', 'etiquette'].forEach(function (k) {
      if (p[k]) e.style.setProperty('--' + k, p[k]);
    });
    if (gabarit && gabarit.tailleTitre) e.style.setProperty('--t-titre', gabarit.tailleTitre + 'pt');
    if (gabarit && gabarit.tailleTexte) e.style.setProperty('--t-texte', gabarit.tailleTexte + 'pt');
  }
  function etiquette(carte) {
    return carte.lot == null ? null : el('div', 'c-lot', 'Lot ' + carte.lot);
  }

  /* L'adresse de l'illustration. `illustrationApercu` est une image que l'outil
     d'edition vient de recevoir et qui n'est pas encore dans le depot. */
  function sourceIllustration(carte, racine) {
    if (carte.illustrationApercu) return carte.illustrationApercu;
    var i = carte.illustration;
    return i && i.web ? (racine || '') + i.web : '';
  }

  function recto(carte, gabarit, racine) {
    var c = el('div', 'carte carte-recto');
    c.dataset.n = carte.n;
    poserCouleurs(c, carte, gabarit);
    var cad = carte.cadrage || {};
    var illu = el('div', 'c-illu');
    illu.dataset.mode = cad.mode || 'plein';
    illu.style.setProperty('--ajustement', cad.ajustement || 'cover');
    illu.style.setProperty('--echelle', cad.echelle != null ? cad.echelle : 1);
    var d = cad.decalage || {};
    illu.style.setProperty('--dx', (Number(d.x) || 0) + 'mm');
    illu.style.setProperty('--dy', (Number(d.y) || 0) + 'mm');
    if (cad.fond) { illu.style.setProperty('--illu-fond', cad.fond); c.style.setProperty('--illu-fond', cad.fond); }
    var src = sourceIllustration(carte, racine);
    if (src) {
      var img = el('img'); img.alt = ''; img.decoding = 'async'; img.src = src;
      illu.appendChild(img);
    } else illu.classList.add('vide');
    c.appendChild(illu);

    var b = el('div', 'c-bandeau');
    b.appendChild(el('div', 'c-lisere'));
    var fond = el('div', 'c-bandeau-fond');
    fond.appendChild(el('h3', 'c-titre', typo(carte.titre)));
    b.appendChild(fond);
    c.appendChild(b);

    var past = el('div', 'c-pastille');
    past.appendChild(el('span', '', String(carte.n)));
    c.appendChild(past);
    var lot = etiquette(carte);
    if (lot) c.appendChild(lot);
    return c;
  }

  function verso(carte, gabarit) {
    var c = el('div', 'carte carte-verso');
    c.dataset.n = carte.n;
    poserCouleurs(c, carte, gabarit);
    c.appendChild(el('div', 'v-bande'));
    var corps = el('div', 'v-corps');
    corps.appendChild(el('h3', 'v-titre', typo(carte.titre)));
    corps.appendChild(el('div', 'v-filet'));
    var t = el('div', 'v-texte'), ti = el('div', 'v-texte-int');
    (carte.verso || []).forEach(function (p) { if (String(p).trim()) ti.appendChild(el('p', '', typo(p))); });
    t.appendChild(ti);
    corps.appendChild(t);
    c.appendChild(corps);
    c.appendChild(el('div', 'v-numero', String(carte.n)));
    var lot = etiquette(carte);
    if (lot) c.appendChild(lot);
    return c;
  }

  /* AJUSTER UNE CARTE POSEE DANS LA PAGE. Les mesures n'ont de sens qu'une fois
     la carte dans le document et la police chargee : mesurer avant, c'est
     mesurer la police de repli, plus etroite ou plus large.
     - Titre : deux lignes au plus. Il descend de tailleTitre (22 pt) jusqu'a
       tailleTitreMin (17 pt) ; au-dela, une alerte.
     - Verso : resserre puis reduit jusqu'a tailleTexteMin (11 pt) pour tenir,
       sans alerte ; une alerte seulement s'il deborde encore a cette taille.
       La taille retenue est notee dans data-taille-verso.
     Rend la liste des alertes (textes courts, en francais). */
  function ajuster(carteEl, gabarit) {
    var alertes = [];
    var tt = (gabarit && gabarit.tailleTitre) || 22;
    var ttMin = (gabarit && gabarit.tailleTitreMin) || 17;
    carteEl.querySelectorAll('.c-titre, .v-titre').forEach(function (h) {
      var fs = tt;
      h.style.setProperty('font-size', fs + 'pt');
      var ligne = function () { return parseFloat(getComputedStyle(h).lineHeight) || fs * 1.6; };
      while (h.offsetHeight > ligne() * 2.2 && fs > ttMin) { fs -= 0.5; h.style.setProperty('font-size', fs + 'pt'); }
      if (h.offsetHeight > ligne() * 2.2) alertes.push('Le titre tient sur plus de deux lignes');
    });
    /* Un verso trop long est REDUIT, sans alerte : on resserre d'abord
       l'interligne, puis on baisse la taille, par quarts de point, jusqu'a ce
       qu'il tienne. L'espace entre paragraphes suit (il est en em). Le texte,
       lui, n'est jamais touche. Seul un texte qui deborde encore a la taille
       minimale (tailleTexteMin) est signale : il ne serait plus lisible. */
    var texte = carteEl.querySelector('.v-texte');
    if (texte) {
      var tx = (gabarit && gabarit.tailleTexte) || 15;
      var txMin = (gabarit && gabarit.tailleTexteMin) || 11;
      var deborde = function () { return texte.scrollHeight > texte.clientHeight + 1; };
      var fsT = tx, lh = 1.32;
      texte.style.setProperty('font-size', fsT + 'pt');
      texte.style.setProperty('line-height', String(lh));
      while (deborde() && lh > 1.22) { lh = Math.round((lh - 0.02) * 100) / 100; texte.style.setProperty('line-height', String(lh)); }
      while (deborde() && fsT > txMin) { fsT -= 0.25; texte.style.setProperty('font-size', fsT + 'pt'); }
      carteEl.dataset.tailleVerso = String(fsT);
      var trop = deborde();
      carteEl.classList.toggle('deborde', trop);
      if (trop) alertes.push('Le texte du verso ne tient pas, même réduit à ' + String(txMin).replace('.', ',') + ' pt');
    }
    var illu = carteEl.querySelector('.c-illu');
    var fond = carteEl.querySelector('.c-bandeau-fond');
    if (illu && fond) illu.style.setProperty('--haut-illu', (fond.offsetHeight / MM - 3.4).toFixed(2) + 'mm');
    return alertes;
  }

  /* L'illustration empeche-t-elle l'impression ? Seulement si elle manque ou ne
     se lit pas : une resolution un peu faible s'imprime quand meme. */
  function verifierImage(carteEl) {
    var illu = carteEl.querySelector('.c-illu');
    if (!illu) return Promise.resolve([]);
    var img = illu.querySelector('img');
    if (!img) return Promise.resolve(['Pas d’illustration']);
    var ok = function () { return img.complete && img.naturalWidth > 0; };
    var p = img.decode ? img.decode().then(ok, function () { return false; })
      : new Promise(function (r) { if (img.complete) r(ok()); else { img.onload = function () { r(true); }; img.onerror = function () { r(false); }; } });
    return p.then(function (lisible) {
      if (lisible) return [];
      illu.classList.add('vide');
      img.remove();
      return ['L’illustration est introuvable ou illisible'];
    });
  }

  /* Une carte posee, ajustee quand tout est pret : police chargee, image lue.
     Rend une promesse de ses alertes. */
  function preparer(carteEl, gabarit) {
    var polices = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    return polices.then(function () {
      var a = ajuster(carteEl, gabarit);
      return carteEl.classList.contains('carte-recto')
        ? verifierImage(carteEl).then(function (b) { return a.concat(b); }) : a;
    });
  }

  /* Pose une carte reduite dans `cadre` a la largeur voulue (en pixels), et rend
     { carte, pret } ou `pret` est la promesse de ses alertes. */
  function dans(cadre, carte, gabarit, face, largeurPx, racine) {
    cadre.textContent = '';
    cadre.classList.add('carte-cadre');
    var c = face === 'verso' ? verso(carte, gabarit) : recto(carte, gabarit, racine);
    var k = largeurPx / (LARGEUR_MM * MM);
    c.style.setProperty('transform', 'scale(' + k + ')');
    cadre.style.setProperty('width', largeurPx + 'px');
    cadre.style.setProperty('height', Math.round(HAUTEUR_MM * MM * k) + 'px');
    cadre.appendChild(c);
    return { carte: c, pret: preparer(c, gabarit) };
  }

  /* Toutes les alertes d'une carte, recto et verso, sans rien afficher : la
     carte est posee hors de la vue le temps de la mesure. */
  function alertes(carte, gabarit, racine) {
    var hote = el('div', 'carte-mesure');
    hote.setAttribute('aria-hidden', 'true');
    document.body.appendChild(hote);
    var r = recto(carte, gabarit, racine), v = verso(carte, gabarit);
    hote.appendChild(r); hote.appendChild(v);
    return Promise.all([preparer(r, gabarit), preparer(v, gabarit)]).then(function (l) {
      hote.remove();
      var tout = l[0].concat(l[1]);
      return tout.filter(function (a, i) { return tout.indexOf(a) === i; });
    });
  }

  window.CarteRendu = {
    LARGEUR_MM: LARGEUR_MM, HAUTEUR_MM: HAUTEUR_MM, MM: MM,
    recto: recto, verso: verso, ajuster: ajuster, preparer: preparer, dans: dans,
    alertes: alertes, palette: palette, typo: typo
  };
})();
