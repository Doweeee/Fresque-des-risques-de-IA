/* ILLUSTRATIONS DES CARTES : des originaux aux versions web.

   LES ORIGINAUX vivent dans contenus/illustrations/, un fichier par carte,
   nomme par l'identifiant de la carte (« deepfake.jpg »). Ils ne sont pas
   publies : ils pesent jusqu'a 8 736 px de large et servent a l'impression.
   Personne ne les modifie a la main pour le web.

   LES VERSIONS WEB vivent dans site/assets/img/illustrations/ : 1 600 px au
   plus, en WebP. C'est ce que dessinent l'outil d'edition et les apercus.

   LE NOM D'UNE VERSION WEB PORTE L'EMPREINTE DE SON ORIGINAL
   (« deepfake-3fa2b1c4d5.webp »). Le site garde les images un jour en cache :
   une illustration remplacee sous le meme nom resterait l'ancienne pendant 24 h
   chez qui l'a deja vue, sans que rien ne le signale. Une empreinte nouvelle
   fait une adresse nouvelle, servie tout de suite.

   CE QUE FAIT LE SCRIPT, pour chaque carte de cartes.json :
     - lit l'original declare dans `illustration.source` ;
     - note sa largeur et sa hauteur (`illustration.largeur`, `.hauteur`) ;
     - fabrique la version web si elle manque, et l'inscrit dans
       `illustration.web` ;
     - efface les versions web qui ne correspondent plus a aucune carte.

   Usage : node scripts/fabriquer-illustrations.mjs
           node scripts/fabriquer-illustrations.mjs --verifier   (n'ecrit rien,
           echoue si une version web manque ou ne correspond plus a l'original) */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = path.join(RACINE, "contenus", "illustrations");
const WEB_REL = "assets/img/illustrations";
const WEB = path.join(RACINE, "site", WEB_REL);
const CARTES = path.join(RACINE, "site", "data", "cartes.json");
const VERIFIER = process.argv.includes("--verifier");

/* 1 600 px : l'illustration occupe au plus la carte entiere, affichee a l'ecran
   a 900 px de large dans les plus grands apercus. Qualite 82 : au-dela, le
   poids grimpe sans difference visible a cette taille. */
const MAX_PX = 1600, QUALITE = 82;

export const empreinte = (buf) => crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10);
export const nomWeb = (id, buf) => `${WEB_REL}/${id}-${empreinte(buf)}.webp`;

async function principal() {
  let sharp;
  try { sharp = (await import("sharp")).default; }
  catch (e) {
    console.error("❌ sharp est absent : lancez « npm install » a la racine du depot.");
    process.exit(1);
  }

  const texte = fs.readFileSync(CARTES, "utf8");
  const fichier = JSON.parse(texte);
  const erreurs = [], faites = [];
  const attendues = new Set();

  for (const c of fichier.cartes) {
    const nom = `carte ${c.n} (${c.id})`;
    const src = c.illustration && c.illustration.source;
    if (!src) { erreurs.push(`${nom} : pas d'illustration (illustration.source).`); continue; }
    const chemin = path.join(SOURCES, src);
    if (!fs.existsSync(chemin)) { erreurs.push(`${nom} : original introuvable : contenus/illustrations/${src}`); continue; }

    const buf = fs.readFileSync(chemin);
    let meta;
    try { meta = await sharp(buf).metadata(); }
    catch (e) { erreurs.push(`${nom} : original illisible (${src}) : ${e.message}`); continue; }
    /* Une photo prise de cote declare sa rotation dans ses EXIF : la largeur
       utile est alors sa hauteur brute. */
    const tourne = (meta.orientation || 1) >= 5;
    const largeur = tourne ? meta.height : meta.width, hauteur = tourne ? meta.width : meta.height;

    const web = nomWeb(c.id, buf);
    attendues.add(path.basename(web));
    const cible = path.join(RACINE, "site", web);
    const a_jour = c.illustration.web === web && c.illustration.largeur === largeur
      && c.illustration.hauteur === hauteur && fs.existsSync(cible);
    if (a_jour) continue;

    if (VERIFIER) {
      erreurs.push(`${nom} : version web absente ou perimee. Lancez : node scripts/fabriquer-illustrations.mjs`);
      continue;
    }
    if (!fs.existsSync(cible)) {
      fs.mkdirSync(WEB, { recursive: true });
      await sharp(buf).rotate()
        .resize({ width: MAX_PX, height: MAX_PX, fit: "inside", withoutEnlargement: true })
        .webp({ quality: QUALITE, effort: 6 })
        .toFile(cible);
    }
    c.illustration = { source: src, largeur, hauteur, web };
    faites.push(nom);
  }

  /* Les versions web orphelines : une illustration remplacee laisse derriere
     elle l'ancienne version, qu'aucune carte ne cite plus. */
  const orphelines = fs.existsSync(WEB)
    ? fs.readdirSync(WEB).filter((f) => f.endsWith(".webp") && !attendues.has(f)) : [];
  if (VERIFIER && orphelines.length) {
    erreurs.push(`versions web qu'aucune carte n'utilise : ${orphelines.join(", ")}`);
  }

  if (erreurs.length) {
    console.error("❌ Illustrations :\n  - " + erreurs.join("\n  - "));
    process.exit(1);
  }
  if (VERIFIER) {
    console.log(`✅ Illustrations : ${fichier.cartes.length} cartes, versions web a jour.`);
    return;
  }
  for (const f of orphelines) fs.rmSync(path.join(WEB, f));
  const nouveau = JSON.stringify(fichier, null, 2) + "\n";
  if (nouveau !== texte) fs.writeFileSync(CARTES, nouveau);
  console.log(`✅ Illustrations : ${faites.length} mise(s) a jour, ${orphelines.length} orpheline(s) effacee(s).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await principal();
