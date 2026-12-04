/* PAGE DE FABRIQUE (scripts/fabriquer-cartes.mjs).

   Le script la pilote : `Fabrique.planche()` pose toutes les cartes sur les
   feuilles d'impression ; `Fabrique.carte(id, face)` pose une carte seule, a
   sa taille reelle, pour en faire une image. Meme rendu que l'outil
   d'edition (assets/js/carte-rendu.js) : ce qu'on y a regle est ce qui sort. */
(function () {
  'use strict';
  var donnees = Promise.all([
    fetch('../../data/cartes.json').then(function (r) { return r.json(); }),
    fetch('../../data/gabarit.json').then(function (r) { return r.json(); })
  ]);

  function planche() {
    document.getElementById('seule').textContent = '';
    return donnees.then(function (d) {
      return Planche.poser(document.getElementById('feuilles'), d[0].cartes, d[1], { quoi: 'planche', racine: '../../' });
    });
  }

  function carte(id, face) {
    document.getElementById('feuilles').textContent = '';
    return donnees.then(function (d) {
      var c = d[0].cartes.find(function (x) { return x.id === id; });
      if (!c) throw new Error('carte inconnue : ' + id);
      var box = document.getElementById('seule');
      box.textContent = '';
      var el = face === 'verso' ? CarteRendu.verso(c, d[1]) : CarteRendu.recto(c, d[1], '../../');
      box.appendChild(el);
      return CarteRendu.preparer(el, d[1]);
    });
  }

  window.Fabrique = { planche: planche, carte: carte };
  document.documentElement.dataset.fabrique = 'prete';
})();
