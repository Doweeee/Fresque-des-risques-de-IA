/* LES IMAGES FABRIQUEES DES CARTES (scripts/fabriquer-cartes.mjs). `node --test`.

   Un liseré blanc est apparu sur le bord droit des cartes de l'accueil et de
   la galerie : la capture embarquait un filet du fond de la page (une carte
   fait 559,37 px, la capture s'arrondissait a 560). Rien ne le signalait,
   sauf l'oeil. Ce test compare la derniere colonne de chaque recto aux
   colonnes voisines : un bord nettement plus clair est un filet de fond. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CARTES = JSON.parse(fs.readFileSync(path.join(RACINE, "site/data/cartes.json"), "utf8")).cartes;
let sharp = null;
try { sharp = (await import("sharp")).default; } catch (e) { /* sans sharp, test saute */ }

test("aucune image de carte n'a de filet clair sur ses bords droit ou bas", { skip: !sharp && "sharp absent" }, async () => {
  const fautifs = [];
  for (const c of CARTES) {
    for (const f of [c.image.carte, c.image.vignette, c.image.petite]) {
      const { data, info } = await sharp(path.join(RACINE, "site", f)).raw().toBuffer({ resolveWithObject: true });
      const lum = (x, y) => { const i = (y * info.width + x) * info.channels; return (data[i] + data[i + 1] + data[i + 2]) / 3; };
      const col = (x) => { let t = 0; for (let y = 0; y < info.height; y++) t += lum(x, y); return t / info.height; };
      const lig = (y) => { let t = 0; for (let x = 0; x < info.width; x++) t += lum(x, y); return t / info.width; };
      const droite = col(info.width - 1) - col(info.width - 3);
      const bas = lig(info.height - 1) - lig(info.height - 3);
      if (droite > 40 || bas > 40) fautifs.push(`${f} (bord droit +${Math.round(droite)}, bas +${Math.round(bas)})`);
    }
  }
  assert.deepEqual(fautifs, [], "bords anormalement clairs : " + fautifs.slice(0, 4).join(", "));
});
