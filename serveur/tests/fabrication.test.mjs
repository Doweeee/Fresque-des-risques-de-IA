/* LES IMAGES FABRIQUEES DES CARTES (scripts/fabriquer-cartes.mjs). `node --test`.

   Un liseré blanc est apparu sur le bord droit des cartes de l'accueil et de
   la galerie : la capture embarquait un filet du fond de la page (une carte
   fait 559,37 px, la capture s'arrondissait a 560). Rien ne le signalait,
   sauf l'oeil.

   CE QU'ON CHERCHE, ET RIEN D'AUTRE. Un filet de fond se reconnait a ceci :
   dans l'image haute definition, la derniere colonne (ou ligne) est BLANC PUR
   sur presque toute sa longueur, alors que la ligne juste a l'interieur ne
   l'est pas. Une illustration claire qui touche le bord (le tableau blanc de
   la carte « Strategies recurrentes », recadre vers le bas) ne repond pas a ce
   portrait : une premiere version de ce test, qui comparait seulement des
   luminosites moyennes, la prenait pour un defaut et bloquait la fabrication.
   On ne regarde que la HD : c'est d'elle que sortent les autres tailles, et la
   reduction y melange les bords avec le contenu. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CARTES = JSON.parse(fs.readFileSync(path.join(RACINE, "site/data/cartes.json"), "utf8")).cartes;
let sharp = null;
try { sharp = (await import("sharp")).default; } catch (e) { /* sans sharp, test saute */ }

/* La part des pixels quasi blancs d'une colonne (x) ou d'une ligne (y). */
function partBlanche(data, info, { x, y }) {
  const n = x !== undefined ? info.height : info.width;
  let b = 0;
  for (let k = 0; k < n; k++) {
    const px = x !== undefined ? x : k, py = y !== undefined ? y : k;
    const i = (py * info.width + px) * info.channels;
    if (data[i] > 250 && data[i + 1] > 250 && data[i + 2] > 250) b++;
  }
  return b / n;
}

test("aucune carte n'a de filet du fond de la page sur ses bords", { skip: !sharp && "sharp absent" }, async () => {
  const fautifs = [];
  for (const c of CARTES) {
    for (const [face, f] of [["recto", c.image.carte], ["verso", c.image.verso.carte]]) {
      const { data, info } = await sharp(path.join(RACINE, "site", f)).raw().toBuffer({ resolveWithObject: true });
      const filet = (bord, dedans) => partBlanche(data, info, bord) > 0.98 && partBlanche(data, info, dedans) < 0.5;
      if (filet({ x: info.width - 1 }, { x: info.width - 6 })) fautifs.push(`${c.id} ${face} : bord droit`);
      if (filet({ y: info.height - 1 }, { y: info.height - 6 })) fautifs.push(`${c.id} ${face} : bord bas`);
    }
  }
  assert.deepEqual(fautifs, [], "filet blanc sur le bord : " + fautifs.slice(0, 4).join(", "));
});
