# Illustrations des cartes : les originaux

Un fichier par carte, **nommé par l'identifiant de la carte** (`deepfake.jpg`,
`modele-ia.png`…), en pleine résolution. C'est la source de l'impression ; ces
fichiers ne sont pas publiés sur le site.

`site/data/cartes.json` dit quelle illustration va avec quelle carte
(`illustration.source`) et comment elle est placée au recto (`cadrage`).

## Remplacer une illustration

1. Déposer le nouvel original ici, sous le nom `<identifiant>.png` ou `.jpg`.
2. Mettre ce nom dans `illustration.source` de la carte (si l'extension change).
3. Lancer `node scripts/fabriquer-illustrations.mjs` : il fabrique la version
   web (`site/assets/img/illustrations/<identifiant>-<empreinte>.webp`), met à
   jour `cartes.json` et efface l'ancienne version web.

La CI refuse un dépôt où une version web manque ou ne correspond plus à son
original (`--verifier`). L'outil d'édition (`/edition/`) fera ces étapes à
votre place.

## Pourquoi une empreinte dans le nom de la version web

Le site garde les images un jour en cache. Une illustration remplacée sous le
même nom resterait l'ancienne pendant 24 h chez qui l'a déjà vue. Une empreinte
nouvelle donne une adresse nouvelle, servie tout de suite.
