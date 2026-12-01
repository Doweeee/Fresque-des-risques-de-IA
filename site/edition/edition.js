/* OUTIL D'EDITION DES CARTES.

   On y modifie le jeu (textes, numeros, lots, illustrations, cadrages,
   couleurs), on voit le resultat tel qu'il sera imprime, et on envoie le tout
   en UNE proposition, relue avant publication (netlify/functions/edition.js).

   LE BROUILLON EST FAIT DE DIFFERENCES, carte par carte (par identifiant), et
   non d'une copie du jeu. Si le jeu change entre-temps (une autre mise a jour
   acceptee), les modifications se reappliquent sur la nouvelle version au lieu
   de l'ecraser. Il vit dans ce navigateur (localStorage) ; les images, trop
   lourdes pour lui, dans IndexedDB.

   Le rendu des cartes est celui de l'impression (assets/js/carte-rendu.js). */
(function () {
  'use strict';
  var R = document.documentElement.dataset.racine || '../';
  var API = '/.netlify/functions/edition';
  var CLE = 'fresque-edition-v1', CLE_CODE = 'fresque-edition-code';
  var LARGEUR_APERCU = 460, LARGEUR_LISTE = 64, LARGEUR_MUR = 236;
  var MAX_ORIGINAL_PX = 3000, MAX_WEB_PX = 1600, MAX_ORIGINAL_OCTETS = 3.6 * 1024 * 1024;
  var ROLES = ['bandeau', 'lisere', 'accent', 'texte', 'etiquette'];
  var NOMS_ROLES = { bandeau: 'Bandeau', lisere: 'Liseré', accent: 'Accent', texte: 'Texte sur couleur', etiquette: 'Étiquette « Lot »' };
  var CADRAGE_DEFAUT = { mode: 'plein', ajustement: 'cover', echelle: 1, decalage: { x: 0, y: 0 } };
  var FOND_DEFAUT = '#f4f2ef';

  var $ = function (id) { return document.getElementById(id); };
  var copie = function (o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); };
  var egal = function (a, b) { return JSON.stringify(a) === JSON.stringify(b); };
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }

  var code = '';
  var base = null;        // { cartes, gabarit, empreinte, envoi, enAttente, idsReserves }
  var brouillon = null;   // voir brouillonVide()
  var images = {};        // id -> { original, web, url, largeur, hauteur, ext }
  var jeu = [];           // les cartes telles qu'elles seront, numerotees
  var gabarit = null;     // le gabarit tel qu'il sera
  var choix = null;       // identifiant de la carte ouverte
  var alertes = {};       // id -> [textes]

  /* ======================================================================
     Stockage local : le brouillon (localStorage), les images (IndexedDB)
     ====================================================================== */
  function brouillonVide(empreinte) {
    return { base: empreinte, cartes: {}, ajouts: {}, retraits: [], ordre: null, images: {}, lots: {} };
  }
  function sauver() {
    try { localStorage.setItem(CLE, JSON.stringify(brouillon)); }
    catch (e) { bandeau('Le brouillon n’a pas pu être gardé dans ce navigateur : ne fermez pas la page avant d’envoyer.', true); }
  }
  function lireBrouillon() {
    try { var b = JSON.parse(localStorage.getItem(CLE) || 'null'); return b && b.cartes ? b : null; }
    catch (e) { return null; }
  }

  var IDB = (function () {
    var p = null;
    function db() {
      if (!p) p = new Promise(function (ok, ko) {
        var r = indexedDB.open('fresque-edition', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('images'); };
        r.onsuccess = function () { ok(r.result); };
        r.onerror = function () { ko(r.error); };
      });
      return p;
    }
    function tx(mode, f) {
      return db().then(function (d) {
        return new Promise(function (ok, ko) {
          var t = d.transaction('images', mode), req = f(t.objectStore('images'));
          t.oncomplete = function () { ok(req && req.result); };
          t.onerror = function () { ko(t.error); };
        });
      });
    }
    return {
      mettre: function (k, v) { return tx('readwrite', function (s) { return s.put(v, k); }).catch(function () {}); },
      lire: function (k) { return tx('readonly', function (s) { return s.get(k); }).catch(function () { return null; }); },
      effacer: function (k) { return tx('readwrite', function (s) { return s.delete(k); }).catch(function () {}); },
      vider: function () { return tx('readwrite', function (s) { return s.clear(); }).catch(function () {}); }
    };
  })();

  /* ======================================================================
     Le serveur
     ====================================================================== */
  function api(corps) {
    corps.jeton = code;
    return fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) { d._statut = r.status; return d; });
      });
  }

  function empreinteTexte(texte) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte)).then(function (h) {
      return Array.prototype.map.call(new Uint8Array(h), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    });
  }

  /* LE JEU DE DEPART. Depuis le depot (via la fonction) quand l'envoi est
     configure : c'est exactement ce que la proposition modifiera. Sinon, les
     fichiers du site : on peut preparer et verifier, pas envoyer. */
  function chargerBase(envoi) {
    if (envoi) {
      return api({ op: 'etat' }).then(function (d) {
        if (!d.ok) throw new Error(d.erreur || 'serveur');
        return { cartes: d.cartes, gabarit: d.gabarit, empreinte: d.base, envoi: true, enAttente: d.enAttente || [], idsReserves: d.idsReserves || [] };
      });
    }
    return Promise.all([
      fetch(R + 'data/cartes.json').then(function (r) { return r.text(); }),
      fetch(R + 'data/gabarit.json').then(function (r) { return r.json(); })
    ]).then(function (l) {
      return empreinteTexte(l[0]).then(function (h) {
        return { cartes: JSON.parse(l[0]), gabarit: l[1], empreinte: h, envoi: false, enAttente: [], idsReserves: [] };
      });
    });
  }

  /* LES CORRECTIONS DEJA PUBLIEES depuis l'espace animateur·ices (le calque)
     ne sont pas encore dans le depot. On les reprend comme des modifications :
     la mise a jour les y fera entrer, et le calque se videra tout seul. */
  function reprendreCalque() {
    if (!window.CalqueCartes) return Promise.resolve(0);
    var avant = copie(base.cartes);
    return window.CalqueCartes.appliquer(copie(base.cartes)).then(function (corrige) {
      var n = 0;
      (corrige.cartes || []).forEach(function (c) {
        var o = avant.cartes.find(function (x) { return x.id === c.id; });
        if (!o) return;
        ['titre', 'verso'].forEach(function (k) {
          var d = brouillon.cartes[c.id] || {};
          if (d[k] === undefined && !egal(o[k], c[k])) { poserChamp(c.id, k, c[k], true); n++; }
        });
      });
      return n;
    }).catch(function () { return 0; });
  }

  /* ======================================================================
     Le jeu courant = la base + le brouillon
     ====================================================================== */
  function carteBase(id) { return base.cartes.cartes.find(function (c) { return c.id === id; }) || null; }
  function ordreBase() {
    return base.cartes.cartes.filter(function (c) { return !c.intro; })
      .sort(function (a, b) { return a.n - b.n; }).map(function (c) { return c.id; });
  }
  /* L'ordre des cartes jouables. Un ordre garde d'une version precedente du
     jeu est adapte : les cartes disparues en sortent, les nouvelles prennent
     leur place d'origine. */
  function ordreCourant() {
    var existants = {};
    base.cartes.cartes.forEach(function (c) { if (!c.intro) existants[c.id] = true; });
    Object.keys(brouillon.ajouts).forEach(function (id) { existants[id] = true; });
    brouillon.retraits.forEach(function (id) { delete existants[id]; });
    var ordre = (brouillon.ordre || ordreBase()).filter(function (id) { return existants[id]; });
    ordreBase().concat(Object.keys(brouillon.ajouts)).forEach(function (id, i) {
      if (existants[id] && ordre.indexOf(id) === -1) ordre.splice(Math.min(i, ordre.length), 0, id);
    });
    return ordre;
  }

  function calculer() {
    gabarit = copie(base.gabarit);
    Object.keys(brouillon.lots).forEach(function (l) {
      if (gabarit.lots[l]) Object.assign(gabarit.lots[l], brouillon.lots[l]);
    });
    var parId = {};
    base.cartes.cartes.forEach(function (c) { parId[c.id] = copie(c); });
    Object.keys(brouillon.ajouts).forEach(function (id) { parId[id] = copie(brouillon.ajouts[id]); });
    Object.keys(brouillon.cartes).forEach(function (id) {
      if (parId[id] && !brouillon.ajouts[id]) Object.assign(parId[id], copie(brouillon.cartes[id]));
    });
    Object.keys(images).forEach(function (id) {
      if (!parId[id]) return;
      parId[id].illustrationApercu = images[id].url;
      parId[id].illustration = { source: id + '.' + images[id].ext, largeur: images[id].largeur, hauteur: images[id].hauteur, web: '(nouvelle)' };
    });
    var intro = base.cartes.cartes.find(function (c) { return c.intro; });
    jeu = [Object.assign(parId[intro.id], { n: 0 })];
    ordreCourant().forEach(function (id, i) { jeu.push(Object.assign(parId[id], { n: i + 1 })); });
    if (!jeu.some(function (c) { return c.id === choix; })) choix = (jeu[1] || jeu[0]).id;
  }
  function carte(id) { return jeu.find(function (c) { return c.id === id; }); }

  /* Ce qui differe de la base pour une carte, en mots. */
  function modifsCarte(c) {
    if (brouillon.ajouts[c.id]) return ['nouvelle carte'];
    var o = carteBase(c.id); if (!o) return [];
    var d = [];
    if (o.n !== c.n) d.push('numéro ' + o.n + ' → ' + c.n);
    if (o.lot !== c.lot) d.push('lot ' + o.lot + ' → ' + c.lot);
    if (o.titre !== c.titre) d.push('titre');
    if (!egal(o.verso, c.verso)) d.push('verso');
    if (images[c.id]) d.push('illustration');
    if (!egal(o.cadrage, c.cadrage)) d.push('cadrage');
    return d;
  }
  /* Le resume de toute la mise a jour. La fonction refait le sien, qui fait
     foi, a partir des fichiers ; celui-ci sert a relire avant d'envoyer. */
  function resume() {
    var l = [], decales = 0;
    jeu.forEach(function (c) {
      var d = modifsCarte(c);
      if (!d.length) return;
      if (d.length === 1 && /^numéro/.test(d[0])) { decales++; return; }
      l.push(c.n + '. ' + c.titre + ' : ' + d.join(', '));
    });
    if (decales) l.push(decales + ' carte(s) changent seulement de numéro');
    brouillon.retraits.forEach(function (id) { var o = carteBase(id); if (o) l.push('Retirée : ' + o.n + '. ' + o.titre); });
    Object.keys(brouillon.lots).forEach(function (k) {
      var r = ROLES.filter(function (x) { return base.gabarit.lots[k] && brouillon.lots[k][x] && brouillon.lots[k][x] !== base.gabarit.lots[k][x]; });
      if (r.length) l.push('Couleurs du lot ' + k + ' : ' + r.map(function (x) { return NOMS_ROLES[x].toLowerCase(); }).join(', '));
    });
    return l;
  }

  /* ======================================================================
     Modifier le brouillon
     ====================================================================== */
  /* Un champ revenu a sa valeur d'origine sort du brouillon : sinon on ne
     saurait plus distinguer « modifie » de « modifie puis remis ». */
  function poserChamp(id, champ, valeur, silencieux) {
    if (brouillon.ajouts[id]) brouillon.ajouts[id][champ] = copie(valeur);
    else {
      var o = carteBase(id);
      var d = brouillon.cartes[id] || {};
      if (o && egal(o[champ], valeur)) delete d[champ]; else d[champ] = copie(valeur);
      if (Object.keys(d).length) brouillon.cartes[id] = d; else delete brouillon.cartes[id];
    }
    if (!silencieux) apresModif();
  }

  function deplacer(id, nouveauN) {
    var ordre = ordreCourant();
    var i = ordre.indexOf(id);
    if (i === -1) return;
    var j = Math.max(0, Math.min(ordre.length - 1, nouveauN - 1));
    if (i === j) return;
    ordre.splice(i, 1);
    ordre.splice(j, 0, id);
    brouillon.ordre = egal(ordre, ordreBase()) ? null : ordre;
    apresModif(true);
  }

  function retirer(id) {
    if (brouillon.ajouts[id]) {
      delete brouillon.ajouts[id];
      oublierImage(id);
    } else if (brouillon.retraits.indexOf(id) === -1) {
      brouillon.retraits.push(id);
      delete brouillon.cartes[id];
      oublierImage(id);
    }
    if (brouillon.ordre) brouillon.ordre = brouillon.ordre.filter(function (x) { return x !== id; });
    apresModif(true);
  }

  function nouvelId(titre) {
    var b = String(titre || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').filter(Boolean).slice(0, 5).join('-');
    if (!b || !/[a-z]/.test(b)) b = 'carte';
    b = b.slice(0, 32).replace(/-+$/, '');
    var pris = {};
    base.cartes.cartes.concat(jeu).forEach(function (c) { pris[c.id] = true; });
    Object.keys(brouillon.ajouts).forEach(function (k) { pris[k] = true; });
    (base.idsReserves || []).forEach(function (k) { pris[k] = true; });
    var id = b, k = 2;
    while (pris[id]) id = b + '-' + (k++);
    return id;
  }

  function ajouter(titre, lot) {
    var id = nouvelId(titre);
    brouillon.ajouts[id] = { id: id, intro: false, lot: lot, titre: titre, verso: ['Texte à écrire.'], cadrage: copie(CADRAGE_DEFAUT) };
    var ordre = ordreCourant();
    if (ordre.indexOf(id) === -1) ordre.push(id);
    brouillon.ordre = ordre;
    choix = id;
    apresModif(true);
  }

  function annulerCarte(id) {
    if (brouillon.ajouts[id]) { retirer(id); return; }
    delete brouillon.cartes[id];
    oublierImage(id);
    var o = carteBase(id);
    if (o && brouillon.ordre) deplacer(id, o.n);   // revient a son numero d'origine
    apresModif(true);
  }

  function oublierImage(id) {
    delete images[id];
    delete brouillon.images[id];
    IDB.effacer(id);
  }

  /* ======================================================================
     Les images : preparees ici, envoyees a l'envoi
     ====================================================================== */
  function versBlob(canvas, type, qualite) {
    return new Promise(function (ok) { canvas.toBlob(ok, type, qualite); });
  }
  function dessiner(bmp, maxPx) {
    var k = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
    var c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    var g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  }
  function aDeLaTransparence(bmp) {
    var c = dessiner(bmp, 96), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (var i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
    return false;
  }

  /* L'ORIGINAL pour l'impression : 3 000 px au plus (une carte imprimee en
     demande 1 750), moins de 3,6 Mo pour passer en un appel. Un JPEG est
     toujours reencode : cela applique sa rotation EXIF, que le reste de la
     chaine ignorerait. LA VERSION WEB : 1 600 px, WebP, comme
     scripts/fabriquer-illustrations.mjs. */
  function preparerImage(fichier) {
    if (!/^image\/(png|jpeg|webp)$/.test(fichier.type)) return Promise.reject(new Error('Il faut un fichier PNG, JPEG ou WebP.'));
    return createImageBitmap(fichier, { imageOrientation: 'from-image' }).then(function (bmp) {
      var garderTel = fichier.type !== 'image/jpeg' && fichier.size <= MAX_ORIGINAL_OCTETS && Math.max(bmp.width, bmp.height) <= MAX_ORIGINAL_PX;
      var original;
      if (garderTel) original = Promise.resolve(fichier);
      else {
        var alpha = fichier.type !== 'image/jpeg' && aDeLaTransparence(bmp);
        var essai = function (px, q) {
          return versBlob(dessiner(bmp, px), alpha ? 'image/png' : 'image/jpeg', q).then(function (b) {
            return b.size <= MAX_ORIGINAL_OCTETS || px < 1800 ? b : essai(Math.round(px * 0.8), q);
          });
        };
        original = essai(MAX_ORIGINAL_PX, 0.92);
      }
      var web = versBlob(dessiner(bmp, MAX_WEB_PX), 'image/webp', 0.82);
      return Promise.all([original, web]).then(function (l) {
        if (!l[1] || l[1].type !== 'image/webp') throw new Error('Ce navigateur ne sait pas fabriquer d’images WebP : utilisez Firefox, Chrome ou Edge.');
        return createImageBitmap(l[0]).then(function (b2) {
          var ext = l[0].type === 'image/png' ? 'png' : l[0].type === 'image/webp' ? 'webp' : 'jpg';
          return { original: l[0], web: l[1], largeur: b2.width, hauteur: b2.height, ext: ext, nom: fichier.name };
        });
      });
    });
  }

  /* L'APERCU D'UNE IMAGE PAS ENCORE ENVOYEE passe par une adresse « data: ».
     Une adresse « blob: » serait plus legere, mais la politique de securite du
     site ne les autorise pas (img-src 'self' data:) : l'apercu marcherait en
     local et resterait vide en ligne. */
  function enDataURL(blob) {
    return new Promise(function (ok, ko) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result)); };
      r.onerror = function () { ko(r.error); };
      r.readAsDataURL(blob);
    });
  }

  function poserImage(id, im) {
    return enDataURL(im.web).then(function (url) {
      im.url = url;
      images[id] = im;
      brouillon.images[id] = { nom: im.nom, largeur: im.largeur, hauteur: im.hauteur, ext: im.ext };
      return IDB.mettre(id, { original: im.original, web: im.web, largeur: im.largeur, hauteur: im.hauteur, ext: im.ext, nom: im.nom });
    });
  }

  function restaurerImages() {
    return Promise.all(Object.keys(brouillon.images).map(function (id) {
      return IDB.lire(id).then(function (im) {
        if (!im || !im.original || !im.web) { delete brouillon.images[id]; return; }   // image perdue : la carte le dira
        return enDataURL(im.web).then(function (url) { im.url = url; images[id] = im; });
      });
    }));
  }

  /* ======================================================================
     Affichage
     ====================================================================== */
  function bandeau(texte, alerte) {
    var b = $('bandeau');
    b.textContent = texte || '';
    b.classList.toggle('alerte', !!alerte);
    b.hidden = !texte;
  }

  function rendreCompteur() {
    var n = resume().length;
    $('compteur').textContent = n ? n + ' modification' + (n > 1 ? 's' : '') : 'Aucune modification';
    $('btn-tout-annuler').disabled = !n;
    $('btn-envoyer').disabled = !n || !base.envoi;
    $('btn-envoyer').title = base.envoi ? '' : 'L’envoi n’est pas configuré sur ce site : vous pouvez préparer et vérifier, pas envoyer.';
  }

  function rendreListe() {
    var box = $('liste'); box.textContent = '';
    var groupes = [[null, 'Introduction'], [1, 'Lot 1'], [2, 'Lot 2'], [3, 'Lot 3'], [4, 'Lot 4'], [5, 'Lot 5']];
    groupes.forEach(function (g) {
      var membres = jeu.filter(function (c) { return c.lot === g[0]; });
      if (!membres.length) return;
      box.appendChild(el('h2', '', g[1]));
      var ul = el('ul');
      membres.forEach(function (c) {
        var li = el('li');
        var b = el('button', 'ed-item');
        b.type = 'button';
        b.dataset.id = c.id;
        if (c.id === choix) b.setAttribute('aria-current', 'true');
        var v = el('span', 'vignette');
        v.setAttribute('aria-hidden', 'true');
        CarteRendu.dans(v, c, gabarit, 'recto', LARGEUR_LISTE, R);
        b.appendChild(v);
        b.appendChild(el('span', 'nom', c.n + '. ' + c.titre));
        if (modifsCarte(c).length) { b.appendChild(el('span', 'modifiee', '●')); b.appendChild(el('span', 'visuellement-cache', ' (modifiée)')); }
        if ((alertes[c.id] || []).length) { b.appendChild(el('span', 'marque')); b.appendChild(el('span', 'visuellement-cache', ' (alerte)')); }
        b.addEventListener('click', function () { choix = c.id; rendreListeSelection(); rendreCarte(); });
        li.appendChild(b);
        ul.appendChild(li);
      });
      box.appendChild(ul);
    });
  }
  function rendreListeSelection() {
    document.querySelectorAll('.ed-item').forEach(function (b) {
      if (b.dataset.id === choix) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
  }

  var rendus = { recto: null, verso: null };
  function rendreCarte() {
    var c = carte(choix);
    if (!c) return;
    rendus.recto = CarteRendu.dans($('apercu-recto'), c, gabarit, 'recto', LARGEUR_APERCU, R);
    rendus.verso = CarteRendu.dans($('apercu-verso'), c, gabarit, 'verso', LARGEUR_APERCU, R);
    var id = c.id;
    Promise.all([rendus.recto.pret, rendus.verso.pret]).then(function (l) {
      var tout = l[0].concat(l[1]);
      if (brouillon.ajouts[id] && !images[id]) tout.push('Une nouvelle carte a besoin d’une illustration');
      alertes[id] = tout.filter(function (a, i) { return tout.indexOf(a) === i; });
      if (choix === id) rendreAlertes(Number(rendus.verso.carte.dataset.tailleVerso));
    });
    remplirFormulaire(c);
  }

  function rendreAlertes(tailleVerso) {
    var ul = $('alertes'); ul.textContent = '';
    var a = alertes[choix] || [];
    a.forEach(function (t) { ul.appendChild(el('li', '', t)); });
    if (tailleVerso && tailleVerso < (gabarit.tailleTexte || 15)) {
      ul.appendChild(el('li', 'info', 'Texte du verso réduit à ' + String(tailleVerso).replace('.', ',') + ' pt pour tenir sur la carte.'));
    }
    if (!ul.children.length) ul.appendChild(el('li', 'ok', 'Rien à signaler.'));
  }

  function remplirFormulaire(c) {
    var actif = document.activeElement;
    var poser = function (id, v) { var e = $(id); if (e !== actif) e.value = v; };
    $('form-titre').textContent = c.n + '. ' + c.titre;
    poser('f-n', c.n);
    $('f-n').max = jeu.length - 1;
    var intro = !!c.intro;
    ['f-n', 'f-monter', 'f-descendre', 'f-lot', 'btn-retirer'].forEach(function (id) { $(id).disabled = intro; });
    $('f-monter').disabled = intro || c.n <= 1;
    $('f-descendre').disabled = intro || c.n >= jeu.length - 1;
    poser('f-lot', intro ? '1' : String(c.lot));
    poser('f-titre', c.titre);
    poser('f-verso', (c.verso || []).join('\n\n'));
    var i = c.illustration || {};
    $('f-illu-info').textContent = images[c.id]
      ? 'Nouvelle image : ' + images[c.id].nom + ' (' + images[c.id].largeur + ' × ' + images[c.id].hauteur + ' px), envoyée avec la mise à jour.'
      : (i.source ? i.source + ' · ' + i.largeur + ' × ' + i.hauteur + ' px' : 'Pas encore d’illustration.');
    var k = c.cadrage || CADRAGE_DEFAUT;
    document.querySelectorAll('input[name=f-mode]').forEach(function (r) { r.checked = r.value === k.mode; });
    document.querySelectorAll('input[name=f-ajust]').forEach(function (r) { r.checked = r.value === k.ajustement; });
    poser('f-echelle', k.echelle); $('o-echelle').textContent = Math.round(k.echelle * 100) + ' %';
    poser('f-dx', k.decalage.x); $('o-dx').textContent = String(k.decalage.x).replace('.', ',') + ' mm';
    poser('f-dy', k.decalage.y); $('o-dy').textContent = String(k.decalage.y).replace('.', ',') + ' mm';
    poser('f-fond', k.fond || FOND_DEFAUT);
    $('f-fond-defaut').hidden = !k.fond;
    $('btn-annuler-carte').disabled = !modifsCarte(c).length;
  }

  /* Apres une modification : la carte, sa vignette, le compteur. La liste
     entiere seulement si l'ordre ou les lots ont pu changer. */
  var minuteur = null;
  function apresModif(listeAussi) {
    sauver();
    calculer();
    rendreCompteur();
    clearTimeout(minuteur);
    minuteur = setTimeout(function () {
      rendreCarte();
      if (listeAussi) rendreListe(); else majVignette(choix);
      if (!$('vue-couleurs').hidden) rendreMur();
    }, listeAussi ? 0 : 120);
  }
  function majVignette(id) {
    var b = document.querySelector('.ed-item[data-id="' + id + '"]');
    var c = carte(id);
    if (!b || !c) { rendreListe(); return; }
    CarteRendu.dans(b.querySelector('.vignette'), c, gabarit, 'recto', LARGEUR_LISTE, R);
    b.querySelector('.nom').textContent = c.n + '. ' + c.titre;
    var aMarque = !!b.querySelector('.modifiee');
    if (aMarque !== !!modifsCarte(c).length) rendreListe();
  }

  /* ---------- Couleurs et vue d'ensemble ---------- */
  function vue(nom) {
    ['cartes', 'couleurs'].forEach(function (k) {
      $('onglet-' + k).setAttribute('aria-pressed', String(k === nom));
      $('vue-' + k).hidden = k !== nom;
    });
    if (nom === 'couleurs') { rendrePalettes(); rendreMur(); } else rendreCarte();
  }

  function rendrePalettes() {
    var box = $('palettes'); box.textContent = '';
    Object.keys(gabarit.lots).forEach(function (k) {
      var p = gabarit.lots[k];
      var d = el('div', 'palette');
      d.appendChild(el('h3', '', p.nom || 'Lot ' + k));
      ROLES.forEach(function (r) {
        var l = el('label');
        l.appendChild(el('span', '', NOMS_ROLES[r]));
        var i = el('input'); i.type = 'color'; i.value = p[r];
        i.setAttribute('aria-label', (p.nom || 'Lot ' + k) + ' : ' + NOMS_ROLES[r]);
        i.addEventListener('input', function () {
          var o = base.gabarit.lots[k][r];
          var d2 = brouillon.lots[k] || {};
          if (i.value.toLowerCase() === String(o).toLowerCase()) delete d2[r]; else d2[r] = i.value;
          if (Object.keys(d2).length) brouillon.lots[k] = d2; else delete brouillon.lots[k];
          sauver(); calculer(); rendreCompteur(); rendreMurBientot();
        });
        l.appendChild(i);
        d.appendChild(l);
      });
      var raz = el('button', 'lien', 'Revenir aux couleurs actuelles');
      raz.type = 'button';
      raz.disabled = !brouillon.lots[k];
      raz.addEventListener('click', function () { delete brouillon.lots[k]; sauver(); calculer(); rendreCompteur(); rendrePalettes(); rendreMur(); });
      d.appendChild(raz);
      box.appendChild(d);
    });
  }
  var minuteurMur = null;
  function rendreMurBientot() { clearTimeout(minuteurMur); minuteurMur = setTimeout(rendreMur, 150); }
  function rendreMur() {
    var mur = $('mur'); mur.textContent = '';
    var face = $('mur-verso').checked ? 'verso' : 'recto';
    jeu.forEach(function (c) {
      var b = el('button', 'ed-mur-carte');
      b.type = 'button';
      if ((alertes[c.id] || []).length) b.classList.add('a-alerte');
      var v = el('span'); v.setAttribute('aria-hidden', 'true');
      CarteRendu.dans(v, c, gabarit, face, LARGEUR_MUR, R);
      b.appendChild(v);
      // Le nom du bouton en texte (masque) plutot qu'en aria-label : la carte
      // dessinee montre deja ce texte, et les deux doivent concorder.
      b.appendChild(el('span', 'visuellement-cache', c.n + '. ' + c.titre + ((alertes[c.id] || []).length ? ' (alerte)' : '')));
      b.addEventListener('click', function () { choix = c.id; vue('cartes'); rendreListe(); });
      mur.appendChild(b);
    });
  }

  /* ======================================================================
     Le formulaire
     ====================================================================== */
  function cadrageCourant() { var c = carte(choix); return copie((c && c.cadrage) || CADRAGE_DEFAUT); }
  function poserCadrage(f, silencieux) {
    var k = cadrageCourant();
    f(k);
    k.echelle = Math.round(Math.max(0.3, Math.min(3, k.echelle)) * 100) / 100;
    k.decalage.x = Math.round(Math.max(-80, Math.min(80, k.decalage.x)) * 10) / 10;
    k.decalage.y = Math.round(Math.max(-80, Math.min(80, k.decalage.y)) * 10) / 10;
    poserChamp(choix, 'cadrage', k, silencieux);
  }
  function paragraphes(s) {
    return s.split(/\n\s*\n/).map(function (p) { return p.replace(/\s*\n\s*/g, ' ').trim(); }).filter(Boolean);
  }

  function brancher() {
    $('onglet-cartes').addEventListener('click', function () { vue('cartes'); });
    $('onglet-couleurs').addEventListener('click', function () { vue('couleurs'); });
    $('mur-verso').addEventListener('change', rendreMur);

    $('f-titre').addEventListener('input', function (e) { if (e.target.value.trim()) poserChamp(choix, 'titre', e.target.value.trim()); });
    $('f-verso').addEventListener('input', function (e) { var p = paragraphes(e.target.value); if (p.length) poserChamp(choix, 'verso', p); });
    $('f-lot').addEventListener('change', function (e) { poserChamp(choix, 'lot', Number(e.target.value), true); apresModif(true); });
    $('f-n').addEventListener('change', function (e) { var n = Number(e.target.value); if (n >= 1) deplacer(choix, n); });
    $('f-monter').addEventListener('click', function () { deplacer(choix, carte(choix).n - 1); });
    $('f-descendre').addEventListener('click', function () { deplacer(choix, carte(choix).n + 1); });

    document.querySelectorAll('input[name=f-mode]').forEach(function (r) { r.addEventListener('change', function () { poserCadrage(function (k) { k.mode = r.value; }); }); });
    document.querySelectorAll('input[name=f-ajust]').forEach(function (r) { r.addEventListener('change', function () { poserCadrage(function (k) { k.ajustement = r.value; }); }); });
    $('f-echelle').addEventListener('input', function (e) { poserCadrage(function (k) { k.echelle = Number(e.target.value); }); });
    $('f-dx').addEventListener('input', function (e) { poserCadrage(function (k) { k.decalage.x = Number(e.target.value); }); });
    $('f-dy').addEventListener('input', function (e) { poserCadrage(function (k) { k.decalage.y = Number(e.target.value); }); });
    $('f-fond').addEventListener('input', function (e) { poserCadrage(function (k) { k.fond = e.target.value; }); });
    $('f-fond-defaut').addEventListener('click', function () { poserCadrage(function (k) { delete k.fond; }); });
    $('btn-recadrer').addEventListener('click', function () {
      var o = carteBase(choix);
      poserCadrage(function (k) { var d = copie(o ? o.cadrage : CADRAGE_DEFAUT); Object.keys(k).forEach(function (x) { delete k[x]; }); Object.assign(k, d); });
    });

    $('f-illu').addEventListener('change', function (e) {
      var f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      var id = choix;
      $('f-illu-info').textContent = 'Préparation de l’image…';
      preparerImage(f).then(function (im) { return poserImage(id, im); })
        .then(function () { apresModif(true); })
        .catch(function (err) { $('f-illu-info').textContent = err.message; });
    });

    $('btn-annuler-carte').addEventListener('click', function () { annulerCarte(choix); });
    $('btn-retirer').addEventListener('click', function () {
      var c = carte(choix);
      if (!window.confirm('Retirer la carte ' + c.n + ' « ' + c.titre + ' » du jeu ? Les cartes suivantes avanceront d’un numéro. (Vous pourrez l’annuler avec « Tout annuler ».)')) return;
      retirer(choix);
    });
    $('btn-ajouter').addEventListener('click', function () { $('a-titre').value = ''; $('dlg-ajout').showModal(); });
    $('dlg-ajout').addEventListener('close', function () {
      if ($('dlg-ajout').returnValue !== 'ajouter') return;
      var t = $('a-titre').value.trim();
      if (t) ajouter(t, Number($('a-lot').value));
    });

    var arme = null;
    $('btn-tout-annuler').addEventListener('click', function (e) {
      var b = e.currentTarget;
      if (!arme) {
        b.textContent = 'Confirmer : tout annuler ?';
        arme = setTimeout(function () { arme = null; b.textContent = 'Tout annuler'; }, 4000);
        return;
      }
      clearTimeout(arme); arme = null; b.textContent = 'Tout annuler';
      Object.keys(images).forEach(oublierImage);
      brouillon = brouillonVide(base.empreinte);
      IDB.vider();
      apresModif(true);
    });

    brancherOngletsFormulaire();
    suivreHauteurEntete();
    brancherGlisser();
    brancherImpression();
    brancherEnvoi();
    window.addEventListener('beforeunload', function () { sauver(); });
  }

  /* DEUX ONGLETS DANS LE FORMULAIRE : « Texte, n° et lot » (ouvert par
     defaut) et « Image et cadrage ». Les reglages tenaient en une seule
     colonne si longue que le cadrage passait sous la ligne de flottaison :
     on ne voyait plus la carte en le reglant. Clavier : fleches gauche et
     droite, comme tout groupe d'onglets. */
  function brancherOngletsFormulaire() {
    var onglets = [$('tab-texte'), $('tab-image')];
    var choisir = function (o, focus) {
      onglets.forEach(function (x) {
        var actif = x === o;
        x.setAttribute('aria-selected', String(actif));
        x.tabIndex = actif ? 0 : -1;
        $(x.getAttribute('aria-controls')).hidden = !actif;
      });
      if (focus) o.focus();
    };
    onglets.forEach(function (o, i) {
      o.addEventListener('click', function () { choisir(o); });
      o.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        choisir(onglets[(i + (e.key === 'ArrowRight' ? 1 : onglets.length - 1)) % onglets.length], true);
      });
    });
  }

  /* LA LISTE DES CARTES ET LE FORMULAIRE DEFILENT CHACUN DE LEUR COTE, sous
     l'en-tete qui reste en haut : on descend dans la liste ou dans les
     reglages sans perdre la carte de vue. Leur hauteur depend de celle de
     l'en-tete, qui passe sur deux lignes sur un ecran etroit : on la mesure. */
  function suivreHauteurEntete() {
    var entete = document.querySelector('.ed-entete');
    var poser = function () { document.documentElement.style.setProperty('--haut-entete', entete.offsetHeight + 'px'); };
    poser();
    if (window.ResizeObserver) new ResizeObserver(poser).observe(entete);
    else window.addEventListener('resize', poser);
  }

  /* GLISSER L'IMAGE SUR LE RECTO la deplace ; la molette la grossit. Pendant le
     geste on ne touche qu'aux variables CSS de l'image : redessiner la carte a
     chaque pixel la ferait clignoter. On enregistre au lacher. */
  function brancherGlisser() {
    var z = $('apercu-recto'), depart = null;
    var mmParPx = function () { return 148 / LARGEUR_APERCU; };
    var illu = function () { return z.querySelector('.c-illu'); };
    /* Une image se glisse nativement (glisser-deposer du navigateur) : ce geste
       annulait le notre au premier pixel. */
    z.addEventListener('dragstart', function (e) { e.preventDefault(); });
    z.addEventListener('pointerdown', function (e) {
      if (!illu()) return;
      e.preventDefault();
      var k = cadrageCourant();
      depart = { x: e.clientX, y: e.clientY, dx: k.decalage.x, dy: k.decalage.y };
      z.setPointerCapture(e.pointerId);
      z.classList.add('glisse');
    });
    z.addEventListener('pointermove', function (e) {
      if (!depart) return;
      var dx = depart.dx + (e.clientX - depart.x) * mmParPx(), dy = depart.dy + (e.clientY - depart.y) * mmParPx();
      illu().style.setProperty('--dx', dx.toFixed(1) + 'mm');
      illu().style.setProperty('--dy', dy.toFixed(1) + 'mm');
      depart.fx = dx; depart.fy = dy;
    });
    var fin = function () {
      if (!depart) return;
      var d = depart; depart = null;
      z.classList.remove('glisse');
      if (d.fx !== undefined) poserCadrage(function (k) { k.decalage.x = d.fx; k.decalage.y = d.fy; });
    };
    z.addEventListener('pointerup', fin);
    z.addEventListener('pointercancel', fin);
    var molette = null;
    z.addEventListener('wheel', function (e) {
      if (!illu()) return;
      e.preventDefault();
      var k = cadrageCourant();
      var ech = Math.max(0.3, Math.min(3, (molette !== null ? molette : k.echelle) * (e.deltaY < 0 ? 1.05 : 1 / 1.05)));
      molette = ech;
      illu().style.setProperty('--echelle', ech.toFixed(3));
      clearTimeout(z._m);
      z._m = setTimeout(function () { var v = molette; molette = null; poserCadrage(function (k2) { k2.echelle = v; }); }, 250);
    }, { passive: false });
  }

  /* ---------- PDF de verification ---------- */
  function brancherImpression() {
    var imp = $('vue-impression');
    var rendreFeuilles = function () {
      var quoi = document.querySelector('input[name=imp-quoi]:checked').value;
      $('imp-imprimer').disabled = true;
      return Planche.poser($('feuilles'), quoi === 'carte' ? [carte(choix)] : jeu, gabarit, { quoi: quoi, racine: R })
        .then(function () { $('imp-imprimer').disabled = false; });
    };
    $('btn-pdf').addEventListener('click', function () {
      imp.hidden = false; document.body.classList.add('impression-ouverte');
      rendreFeuilles(); $('imp-fermer').focus();
    });
    $('imp-fermer').addEventListener('click', function () {
      imp.hidden = true; document.body.classList.remove('impression-ouverte');
      $('feuilles').textContent = ''; $('btn-pdf').focus();
    });
    document.querySelectorAll('input[name=imp-quoi]').forEach(function (r) { r.addEventListener('change', rendreFeuilles); });
    $('imp-imprimer').addEventListener('click', function () { window.print(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !imp.hidden) $('imp-fermer').click(); });
  }

  /* ======================================================================
     L'envoi
     ====================================================================== */
  function bloquants() {
    var b = [];
    jeu.forEach(function (c) {
      if (brouillon.ajouts[c.id] && !images[c.id]) b.push('La carte ' + c.n + ' « ' + c.titre + ' » n’a pas d’illustration.');
      if (/^Texte à écrire\.?$/.test((c.verso || []).join(' '))) b.push('Le verso de la carte ' + c.n + ' est à écrire.');
    });
    [1, 2, 3, 4, 5].forEach(function (l) { if (!jeu.some(function (c) { return c.lot === l; })) b.push('Le lot ' + l + ' est vide.'); });
    return b;
  }

  function enBase64(blob) {
    return new Promise(function (ok, ko) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(',')[1]); };
      r.onerror = function () { ko(r.error); };
      r.readAsDataURL(blob);
    });
  }

  function cartesAEnvoyer() {
    return { cartes: jeu.map(function (c) {
      var k = copie(c);
      delete k.illustrationApercu;
      if (images[c.id]) delete k.illustration;   // refaite par le serveur
      return k;
    }) };
  }

  function brancherEnvoi() {
    var dlg = $('dlg-envoi');
    $('btn-envoyer').addEventListener('click', function () {
      var ul = $('resume'); ul.textContent = '';
      resume().forEach(function (t) { ul.appendChild(el('li', '', t)); });
      var bl = $('envoi-bloquants'); bl.textContent = '';
      var b = bloquants();
      b.forEach(function (t) { bl.appendChild(el('li', '', t)); });
      $('e-confirmer').disabled = b.length > 0;
      $('envoi-etat').textContent = '';
      $('e-nom').value = $('e-nom').value || localStorage.getItem('fresque-edition-nom') || '';
      dlg.showModal();
    });
    $('form-envoi').addEventListener('submit', function (e) {
      if (e.submitter && e.submitter.value !== 'envoyer') return;
      e.preventDefault();
      envoyer();
    });
  }

  function envoyer() {
    var etat = $('envoi-etat'), bouton = $('e-confirmer');
    var auteur = $('e-nom').value.trim(), motif = $('e-motif').value.trim();
    if (!auteur || !motif) { etat.textContent = 'Indiquez votre prénom et la raison de la mise à jour.'; return; }
    try { localStorage.setItem('fresque-edition-nom', auteur); } catch (e) { /* facultatif */ }
    bouton.disabled = true;
    var ids = Object.keys(images).filter(function (id) { return carte(id); });
    var refs = {};
    var suite = Promise.resolve();
    ids.forEach(function (id, i) {
      suite = suite.then(function () {
        etat.textContent = 'Envoi des images : ' + (i + 1) + ' sur ' + ids.length + '…';
        return Promise.all([enBase64(images[id].original), enBase64(images[id].web)]).then(function (b) {
          return api({ op: 'image', id: id, original: b[0], web: b[1] });
        }).then(function (d) {
          if (!d.ok) throw new Error(d.erreur || 'L’image de la carte « ' + carte(id).titre + ' » a été refusée.');
          refs[id] = { illustration: d.illustration, blobs: d.blobs };
        });
      });
    });
    suite.then(function () {
      etat.textContent = 'Ouverture de la proposition…';
      return api({ op: 'envoyer', auteur: auteur, motif: motif, base: base.empreinte, cartes: cartesAEnvoyer(),
        gabarit: gabarit, images: refs });
    }).then(function (d) {
      if (d.ok) {
        Object.keys(images).forEach(oublierImage);
        brouillon = brouillonVide(base.empreinte);
        IDB.vider();
        sauver();
        $('dlg-envoi').close();
        demarrer().then(function () {
          bandeau('Mise à jour envoyée. Elle attend d’être relue : ' + d.pr.url);
          lienBandeau(d.pr.url);
        });
        return;
      }
      if (d.conflit) {
        etat.textContent = 'Les cartes ont changé entre-temps. Vos modifications sont reprises sur la nouvelle version : relisez-les, puis envoyez à nouveau.';
        return demarrer();
      }
      var msg = d.erreur || 'L’envoi a échoué.';
      if (d.details) msg += ' ' + d.details.join(' ');
      if (d.enAttente && d.enAttente[0]) msg += ' ' + d.enAttente[0].url;
      etat.textContent = msg;
    }).catch(function (err) {
      etat.textContent = err.message || 'L’envoi a échoué. Vos modifications sont gardées : réessayez.';
    }).then(function () { bouton.disabled = bloquants().length > 0; });
  }

  function lienBandeau(url) {
    var b = $('bandeau');
    var t = b.textContent;
    var i = t.indexOf(url);
    if (i === -1) return;
    b.textContent = t.slice(0, i);
    var a = el('a', '', url); a.href = url; a.rel = 'noopener'; a.target = '_blank';
    b.appendChild(a);
  }

  /* ======================================================================
     Demarrage
     ====================================================================== */
  function demarrer() {
    return api({ op: 'verifier' }).then(function (v) {
      return chargerBase(!!v.envoi);
    }).then(function (b) {
      base = b;
      var garde = lireBrouillon();
      var rebase = garde && garde.base !== base.empreinte;
      brouillon = garde || brouillonVide(base.empreinte);
      brouillon.base = base.empreinte;
      return restaurerImages().then(reprendreCalque).then(function (calque) {
        sauver();
        calculer();
        var msgs = [];
        if (!base.envoi) msgs.push('L’envoi n’est pas configuré sur ce site : vous pouvez préparer et vérifier une mise à jour, pas l’envoyer.');
        if (rebase) msgs.push('Le jeu a changé depuis votre dernière visite : vos modifications ont été reprises sur la nouvelle version.');
        if (calque) msgs.push(calque + ' correction(s) publiée(s) depuis l’espace animateur·ices sont reprises dans cette mise à jour.');
        if (base.enAttente.length) msgs.push('Une mise à jour attend déjà d’être relue (' + base.enAttente[0].url + ') : la suivante pourra partir une fois celle-ci acceptée ou refusée.');
        bandeau(msgs.join(' '));
        if (base.enAttente.length) lienBandeau(base.enAttente[0].url);
        rendreCompteur();
        rendreListe();
        rendreCarte();
        return verifierTout();
      });
    });
  }

  /* Les alertes de toutes les cartes, pour la liste. */
  function verifierTout() {
    return jeu.reduce(function (p, c) {
      return p.then(function () {
        return CarteRendu.alertes(c, gabarit, R).then(function (a) {
          if (brouillon.ajouts[c.id] && !images[c.id]) a.push('Une nouvelle carte a besoin d’une illustration');
          alertes[c.id] = a;
        });
      });
    }, Promise.resolve()).then(function () {
      document.documentElement.dataset.alertes = 'pretes';
      rendreListe();
    });
  }

  function entrer(c) {
    code = c;
    return api({ op: 'verifier' }).then(function (d) {
      if (d._statut === 403) throw new Error('Code incorrect.');
      if (d._statut === 429) throw new Error(d.erreur);
      if (!d.ok) throw new Error(d.erreur || 'L’outil d’édition n’est pas disponible.');
      try { sessionStorage.setItem(CLE_CODE, c); } catch (e) { /* le temps de l'onglet seulement */ }
      $('vue-code').hidden = true;
      $('outil').hidden = false;
      brancher();
      return demarrer();
    });
  }

  $('form-code').addEventListener('submit', function (e) {
    e.preventDefault();
    $('code-erreur').textContent = '';
    entrer($('code').value).catch(function (err) { $('code-erreur').textContent = err.message; code = ''; });
  });
  /* Le code n'est garde que le temps de l'onglet, comme dans /admin/. */
  var garde = '';
  try { garde = sessionStorage.getItem(CLE_CODE) || ''; } catch (e) { /* rien */ }
  if (garde) entrer(garde).catch(function () { try { sessionStorage.removeItem(CLE_CODE); } catch (e) { /* rien */ } });
  else $('code').focus();
})();
