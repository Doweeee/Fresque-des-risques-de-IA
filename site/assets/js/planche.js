/* PLANCHE D'IMPRESSION : des cartes rendues par CarteRendu, posees sur des
   feuilles a imprimer (voir assets/css/planche.css).

   Deux formats :
   - « planche » : A4 paysage, 4 cartes par feuille, chaque feuille de rectos
     suivie de la feuille de leurs versos. Pour une impression recto-verso
     « bord long », les versos sont en miroir (les colonnes s'echangent) : le dos
     de chaque carte tombe exactement derriere elle.
   - « carte » : une carte en A6, recto puis verso.

   Le meme module sert a l'apercu PDF de l'outil d'edition et a la fabrication
   du PDF publie : il n'y a qu'une imposition.

   Rend une promesse qui se resout quand toutes les cartes sont pretes (police
   chargee, images lues), avec la liste des alertes par carte. Une fois prete,
   la racine du document porte data-planche="prete" : c'est ce qu'attend un
   script qui imprime la page. */
(function () {
  'use strict';

  function div(cls) { var d = document.createElement('div'); d.className = cls; return d; }

  function feuilleA4(conteneur, cartes, face, gabarit, racine, poses) {
    var f = div('feuille feuille-a4');
    var bloc = div('bloc');
    f.appendChild(bloc);
    conteneur.appendChild(f);
    cartes.forEach(function (c) {
      if (!c) { bloc.appendChild(div('vide')); return; }
      var el = face === 'verso' ? CarteRendu.verso(c, gabarit) : CarteRendu.recto(c, gabarit, racine);
      bloc.appendChild(el);
      poses.push({ carte: c, el: el });
    });
  }

  function poser(conteneur, cartes, gabarit, options) {
    options = options || {};
    var racine = options.racine || '';
    document.documentElement.dataset.planche = 'en-cours';
    conteneur.textContent = '';
    var poses = [];
    var jeu = cartes.slice().sort(function (a, b) { return a.n - b.n; });

    if (options.quoi === 'carte') {
      jeu.forEach(function (c) {
        ['recto', 'verso'].forEach(function (face) {
          var f = div('feuille feuille-a6');
          var el = face === 'verso' ? CarteRendu.verso(c, gabarit) : CarteRendu.recto(c, gabarit, racine);
          f.appendChild(el);
          conteneur.appendChild(f);
          poses.push({ carte: c, el: el });
        });
      });
    } else {
      for (var i = 0; i < jeu.length; i += 4) {
        var groupe = [0, 1, 2, 3].map(function (k) { return jeu[i + k] || null; });
        var miroir = [1, 0, 3, 2].map(function (k) { return groupe[k]; });
        feuilleA4(conteneur, groupe, 'recto', gabarit, racine, poses);
        feuilleA4(conteneur, miroir, 'verso', gabarit, racine, poses);
      }
    }

    return Promise.all(poses.map(function (p) {
      return CarteRendu.preparer(p.el, gabarit).then(function (a) { return { n: p.carte.n, alertes: a }; });
    })).then(function (l) {
      var parN = {};
      l.forEach(function (x) {
        parN[x.n] = (parN[x.n] || []).concat(x.alertes.filter(function (a) { return (parN[x.n] || []).indexOf(a) === -1; }));
      });
      document.documentElement.dataset.planche = 'prete';
      return { feuilles: conteneur.querySelectorAll('.feuille').length, alertes: parN };
    });
  }

  window.Planche = { poser: poser };
})();
