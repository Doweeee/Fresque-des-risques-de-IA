/* FABRIQUE DES CARTES : du jeu (cartes.json + gabarit.json) au PDF imprimable
   et aux images du site.

   Un seul rendu : celui de l'outil d'edition (assets/js/carte-rendu.js),
   pilote dans Chromium par la page site/edition/fabrique/. On en tire :
   - LE PDF A IMPRIMER (site/telechargements/fresque-des-risques-de-l-ia-cartes.pdf) :
     planche A4, 4 cartes par feuille, versos en miroir (recto-verso « bord
     long »), 6 Mo au plus ;
   - LES IMAGES DU SITE, recto et verso de chaque carte, en 300, 560, 900 px
     et en haute definition (galerie, Fresque en ligne, espace
     animateur·ices). Leurs chemins sont ecrits dans cartes.json (`image`).

   STABLE ET INCREMENTAL. Le nom d'une image porte l'empreinte de tout ce qui
   la dessine : les champs de la carte, le gabarit, le code du rendu, la
   police. Une carte inchangee garde ses fichiers ; une carte modifiee en
   recoit de nouveaux, et le cache des navigateurs (un jour) ne sert jamais
   une image perimee. Les fichiers qui ne servent plus sont effaces.
   site/data/fabrication.json garde l'empreinte de la derniere fabrication.

   LES ILLUSTRATIONS DU PDF ne sont pas les versions web : pour chaque carte,
   l'original est reduit a ce qu'il faut pour 300 points par pouce a la taille
   ou il s'imprime (zoom du cadrage compris), aplati sur son fond, en JPEG. La
   qualite baisse par paliers jusqu'a ce que le PDF tienne sous 6 Mo.

   Usage : node scripts/fabriquer-cartes.mjs             (fabrique ce qui manque)
           node scripts/fabriquer-cartes.mjs --tout      (refait tout)
           node scripts/fabriquer-cartes.mjs --verifier  (n'ecrit rien ; echoue
                                                          si la fabrication est perimee) */
import { fileURLToPath } from "node:url";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(RACINE, "site");
const ARGS = process.argv.slice(2);
const VERIFIER = ARGS.includes("--verifier"), TOUT = ARGS.includes("--tout");
const F_CARTES = path.join(SITE, "data", "cartes.json");
const F_GABARIT = path.join(SITE, "data", "gabarit.json");
const F_FAB = path.join(SITE, "data", "fabrication.json");
const PDF = path.join(SITE, "telechargements", "fresque-des-risques-de-l-ia-cartes.pdf");
const POIDS_MAX = 6 * 1000 * 1000;
const DOSSIERS = { petit: "assets/img/cartes", hd: "assets/img/cartes-hd", verso: "assets/img/cartes-verso" };
const LARGEURS = { petite: 300, vignette: 560, grand: 900 };
/* La haute definition : 148 mm a 320 points par pouce, comme les images
   d'avant. Le texte du verso reste net sur fond sombre. */
const HD_PX = 1864;
const MM_PX = 96 / 25.4, CARTE_PX = 148 * MM_PX;

/* Ce qui dessine une carte, en plus de ses propres champs. */
const CODE = [
  "site/assets/css/carte.css", "site/assets/js/carte-rendu.js",
  "site/assets/css/planche.css", "site/assets/js/planche.js",
  "site/edition/fabrique/index.html", "site/edition/fabrique/fabrique.js", "site/edition/fabrique/fabrique.css",
  // Ce script aussi : sa facon de capturer et de compresser change le resultat.
  "scripts/fabriquer-cartes.mjs",
  ...fs.readdirSync(path.join(SITE, "assets/fonts")).filter((f) => f.startsWith("ibm-plex-sans")).map((f) => "site/assets/fonts/" + f)
];
const h = (x) => crypto.createHash("sha256").update(x).digest("hex");
/* Les fins de ligne ne changent pas le rendu : sans cela, un fichier extrait
   sous Windows (CRLF) donnerait d'autres empreintes que sous Linux. */
const lireCode = (f) => { const b = fs.readFileSync(path.join(RACINE, f)); return /\.(woff2)$/.test(f) ? b : b.toString("utf8").replace(/\r\n/g, "\n"); };
const empreinteCode = h(CODE.map((f) => f + ":" + h(lireCode(f))).join("\n"));

const lireJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const fichier = lireJson(F_CARTES);
const gabarit = lireJson(F_GABARIT);
const gabaritRendu = JSON.stringify({ t: [gabarit.tailleTitre, gabarit.tailleTitreMin, gabarit.tailleTexte, gabarit.tailleTexteMin], lots: gabarit.lots });

/* L'empreinte d'une carte : ce qui la dessine, et rien d'autre (pas
   l'explication, qui ne s'imprime pas, ni les chemins d'images qu'on ecrit). */
function empreinteCarte(c) {
  const champs = { n: c.n, intro: !!c.intro, lot: c.lot, titre: c.titre, verso: c.verso,
    illustration: c.illustration && c.illustration.web, cadrage: c.cadrage };
  return h(empreinteCode + "\n" + gabaritRendu + "\n" + JSON.stringify(champs)).slice(0, 10);
}
const nomsCarte = (c, e) => {
  const base = `${c.id}-${e}`;
  const img = {}, verso = {};
  for (const [k, px] of Object.entries(LARGEURS)) {
    img[k] = `${DOSSIERS.petit}/${base}-${px}.webp`;
    verso[k] = `${DOSSIERS.petit}/${base}-verso-${px}.webp`;
  }
  img.carte = `${DOSSIERS.hd}/${base}.webp`;
  verso.carte = `${DOSSIERS.verso}/${base}.webp`;
  return Object.assign(img, { verso });
};
const fichiersImage = (img) => [img.petite, img.vignette, img.grand, img.carte,
  img.verso.petite, img.verso.vignette, img.verso.grand, img.verso.carte];

/* L'empreinte du jeu entier : elle decide s'il faut refaire le PDF. Les
   originaux comptent par leur version web, dont le nom porte leur empreinte. */
const empreinteJeu = h(empreinteCode + "\n" + gabaritRendu + "\n"
  + fichier.cartes.slice().sort((a, b) => a.n - b.n).map((c) => c.id + ":" + empreinteCarte(c) + ":" + (c.illustration && c.illustration.source)).join("\n")).slice(0, 16);

const jouables = fichier.cartes.filter((c) => !c.intro).length;
const precedente = fs.existsSync(F_FAB) ? lireJson(F_FAB) : null;

/* --- Ce qui manque ----------------------------------------------------- */
const aFaire = [];          // cartes dont les images sont a fabriquer
const attendus = new Set();
for (const c of fichier.cartes) {
  const e = empreinteCarte(c);
  const img = nomsCarte(c, e);
  fichiersImage(img).forEach((f) => attendus.add(f));
  const presentes = fichiersImage(img).every((f) => fs.existsSync(path.join(SITE, f)));
  const ecrites = JSON.stringify(c.image) === JSON.stringify(img);
  if (TOUT || !presentes || !ecrites) aFaire.push({ c, img, refaire: TOUT || !presentes });
}
const orphelines = [];
for (const d of Object.values(DOSSIERS)) {
  const abs = path.join(SITE, d);
  if (!fs.existsSync(abs)) continue;
  for (const f of fs.readdirSync(abs)) if (f.endsWith(".webp") && !attendus.has(d + "/" + f)) orphelines.push(d + "/" + f);
}
const pdfPerime = TOUT || !precedente || precedente.empreinte !== empreinteJeu || !fs.existsSync(PDF);

/* Les trois cartes de l'accueil (FR et EN) sont ecrites dans la page :
   leurs <img> portent data-carte et data-face, et suivent la fabrication. */
const PAGES_ACCUEIL = ["site/index.html", "site/en/index.html"];
/* Le poids annonce sur le bouton de telechargement (« PDF · 5 Mo »), arrondi
   au megaoctet superieur : on ne promet jamais moins que ce qu'on sert. */
function poidsAnnonce(contenu) {
  const octets = fs.existsSync(PDF) ? fs.statSync(PDF).size : 0;
  if (!octets) return contenu;
  const mo = Math.max(1, Math.ceil(octets / 1e6));
  return contenu.replace(/PDF · \d+ Mo/g, `PDF · ${mo} Mo`).replace(/PDF · \d+ MB/g, `PDF · ${mo} MB`);
}
function accueilAJour(contenu, parId) {
  return poidsAnnonce(contenu).replace(/<img([^>]*?)\sdata-carte="([a-z0-9-]+)"\sdata-face="(recto|verso)"([^>]*?)>/g, (tout, avant, id, face, apres) => {
    const c = parId[id];
    if (!c || !c.image) return tout;
    const chemin = face === "verso" ? c.image.verso.vignette : c.image.vignette;
    // On garde le prefixe de la page (« ../ » pour la version anglaise).
    const re = (s) => s.replace(/\ssrc="((?:\.\.\/)*)[^"]*"/, (m, prefixe) => ` src="${prefixe}${chemin}"`);
    return `<img${re(avant)} data-carte="${id}" data-face="${face}"${re(apres)}>`;
  });
}

if (VERIFIER) {
  const pb = [];
  if (aFaire.length) pb.push(`images a fabriquer pour : ${aFaire.map((x) => x.c.id).join(", ")}`);
  if (orphelines.length) pb.push(`${orphelines.length} image(s) qu'aucune carte n'utilise (ex. ${orphelines[0]})`);
  if (pdfPerime) pb.push("le PDF a imprimer ne correspond plus au jeu");
  if (precedente && (precedente.compte || {}).total !== fichier.cartes.length) pb.push("le nombre de cartes a change depuis la derniere fabrication");
  const parId = Object.fromEntries(fichier.cartes.map((c) => [c.id, c]));
  for (const p of PAGES_ACCUEIL) {
    const t = fs.readFileSync(path.join(RACINE, p), "utf8");
    if (accueilAJour(t, parId) !== t) pb.push(`${p} : images des cartes de l'accueil ou poids du PDF annonce a mettre a jour`);
  }
  if (pb.length) {
    console.error("❌ Fabrication perimee :\n  - " + pb.join("\n  - ") + "\n  Lancez : node scripts/fabriquer-cartes.mjs"
      + "\n  (une mise a jour envoyee depuis l'outil d'edition est fabriquee automatiquement par la CI).");
    process.exit(1);
  }
  console.log(`✅ Fabrication a jour : ${fichier.cartes.length} cartes, PDF ${(fs.statSync(PDF).size / 1e6).toFixed(1)} Mo.`);
  process.exit(0);
}

/* Rien a dessiner : on remet seulement les pages d'accueil d'aplomb s'il le
   faut (images de l'accueil, poids annonce). */
if (!aFaire.length && !orphelines.length && !pdfPerime) {
  const parId0 = Object.fromEntries(fichier.cartes.map((c) => [c.id, c]));
  let n = 0;
  for (const p of PAGES_ACCUEIL) {
    const t = fs.readFileSync(path.join(RACINE, p), "utf8");
    const u = accueilAJour(t, parId0);
    if (u !== t) { fs.writeFileSync(path.join(RACINE, p), u); n++; }
  }
  console.log(n ? `✅ Images et PDF a jour ; ${n} page(s) d'accueil remise(s) a jour.` : "✅ Rien a fabriquer : images et PDF sont a jour.");
  process.exit(0);
}

/* --- Le navigateur et la page de fabrique ---------------------------- */
const sharp = (await import("sharp")).default;
const { chromium } = await (async () => {
  try { return await import("playwright"); } catch (e) { return await import("playwright-core"); }
})();

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
/* Les illustrations demandees par la page pour le PDF : au lieu de la version
   web, une version d'impression, preparee depuis l'original (voir plus bas). */
let illustrationsImpression = null;
const serveur = http.createServer(async (req, res) => {
  const p = decodeURIComponent(req.url.split("?")[0]);
  if (illustrationsImpression && illustrationsImpression.has(p)) {
    res.writeHead(200, { "content-type": "image/jpeg" });
    return res.end(await illustrationsImpression.get(p)());
  }
  const f = path.join(SITE, p.endsWith("/") ? p + "index.html" : p);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => serveur.listen(0, "127.0.0.1", r));
const B = `http://127.0.0.1:${serveur.address().port}/edition/fabrique/`;
const nav = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const erreurs = [];

/* --- Les images du site ------------------------------------------------ */
if (aFaire.some((x) => x.refaire)) {
  const ctx = await nav.newContext({ deviceScaleFactor: HD_PX / CARTE_PX, viewport: { width: 700, height: 500 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => erreurs.push(e.message));
  await page.goto(B);
  await page.waitForFunction(() => document.documentElement.dataset.fabrique === "prete");
  for (const { c, img, refaire } of aFaire) {
    if (!refaire) continue;
    for (const face of ["recto", "verso"]) {
      const alertes = await page.evaluate(([id, f]) => Fabrique.carte(id, f), [c.id, face]);
      if (alertes.some((a) => /illustration/i.test(a))) erreurs.push(`carte ${c.n} (${c.id}) : ${alertes.join(", ")}`);
      /* LE RECTANGLE EXACT DE LA CARTE. Une carte fait 148 mm, soit 559,37 px :
         la capture d'un element s'arrondit a 560 px et embarquait un filet du
         fond blanc de la page sur le bord droit (3 px en HD). On capture la
         zone mesuree, au dixieme de pixel, puis on retaille a la largeur voulue. */
      const r = await page.locator("#seule .carte").boundingBox();
      // 0,4 px de moins a droite et en bas (0,1 mm) : le dernier pixel n'est
      // plus a moitie fait du fond de la page.
      const png = await page.screenshot({ type: "png", clip: { x: r.x, y: r.y, width: r.width - 0.4, height: r.height - 0.4 } });
      const cible = face === "verso" ? img.verso : img;
      fs.mkdirSync(path.dirname(path.join(SITE, cible.carte)), { recursive: true });
      await sharp(png).resize({ width: HD_PX }).webp({ quality: 90, effort: 5 }).toFile(path.join(SITE, cible.carte));
      for (const [k, px] of Object.entries(LARGEURS)) {
        await sharp(png).resize({ width: px }).webp({ quality: 85, effort: 5 }).toFile(path.join(SITE, cible[k]));
      }
    }
    process.stdout.write(`  carte ${c.n} (${c.id})\n`);
  }
  await ctx.close();
}
for (const { c, img } of aFaire) c.image = img;

/* --- Le PDF ------------------------------------------------------------- */
let bilanPdf = precedente && precedente.pdf;
if (pdfPerime) {
  /* La largeur, en pixels, qu'une illustration occupe a 300 points par pouce :
     toute la carte (148 mm, 1 748 px), multipliee par son zoom. On ne grossit
     jamais l'original. */
  const parWeb = new Map();
  for (const c of fichier.cartes) if (c.illustration) parWeb.set("/" + c.illustration.web, c);
  const preparer = async (c, q) => {
    const src = path.join(RACINE, "contenus", "illustrations", c.illustration.source);
    const cible = Math.min(3600, Math.ceil(1748 * Math.max(1, (c.cadrage && c.cadrage.echelle) || 1)));
    return sharp(src).rotate()
      .resize({ width: cible, height: cible, fit: "inside", withoutEnlargement: true })
      .flatten({ background: (c.cadrage && c.cadrage.fond) || "#f4f2ef" })
      .jpeg({ quality: q, mozjpeg: true }).toBuffer();
  };
  const pages = Math.ceil(fichier.cartes.length / 4) * 2;
  let pdf = null, qualite = null;
  for (const q of [82, 74, 66, 58, 50]) {
    const memo = new Map();
    illustrationsImpression = new Map([...parWeb].map(([url, c]) => [url, () => {
      if (!memo.has(url)) memo.set(url, preparer(c, q));
      return memo.get(url);
    }]));
    const ctx = await nav.newContext();
    const page = await ctx.newPage();
    page.on("pageerror", (e) => erreurs.push(e.message));
    await page.goto(B);
    await page.waitForFunction(() => document.documentElement.dataset.fabrique === "prete");
    await page.evaluate(() => Fabrique.planche());
    await page.waitForFunction(() => document.documentElement.dataset.planche === "prete", { timeout: 120000 });
    await page.emulateMedia({ media: "print" });
    pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    await ctx.close();
    qualite = q;
    console.log(`  PDF en qualite ${q} : ${(pdf.length / 1e6).toFixed(2)} Mo`);
    if (pdf.length <= POIDS_MAX) break;
  }
  illustrationsImpression = null;
  const texte = pdf.toString("latin1");
  const n = (texte.match(/\/Type\s*\/Page[^s]/g) || []).length;
  if (n !== pages) erreurs.push(`le PDF a ${n} pages au lieu de ${pages}`);
  if (pdf.length > POIDS_MAX) erreurs.push(`le PDF pese ${(pdf.length / 1e6).toFixed(1)} Mo, au-dela de 6 Mo`);
  if (!erreurs.length) fs.writeFileSync(PDF, pdf);
  bilanPdf = { octets: pdf.length, pages: n, qualite };
}

await nav.close();
serveur.close();
if (erreurs.length) {
  console.error("❌ Fabrication interrompue, rien n'a ete ecrit dans le jeu :\n  - " + erreurs.join("\n  - "));
  process.exit(1);
}

/* --- Ecrire ce qui a change ---------------------------------------------- */
fs.writeFileSync(F_CARTES, JSON.stringify(fichier, null, 2) + "\n");
for (const f of orphelines) fs.rmSync(path.join(SITE, f));
const parId = Object.fromEntries(fichier.cartes.map((c) => [c.id, c]));
for (const p of PAGES_ACCUEIL) {
  const t = fs.readFileSync(path.join(RACINE, p), "utf8");
  const n = accueilAJour(t, parId);
  if (n !== t) fs.writeFileSync(path.join(RACINE, p), n);
}
fs.writeFileSync(F_FAB, JSON.stringify({
  _commentaire: "Ecrit par scripts/fabriquer-cartes.mjs : empreinte du jeu a la derniere fabrication du PDF et des images. Ne pas modifier a la main.",
  empreinte: empreinteJeu,
  compte: { total: fichier.cartes.length, jouables },
  pdf: bilanPdf
}, null, 2) + "\n");

console.log(`\n✅ Fabrication : ${aFaire.filter((x) => x.refaire).length} carte(s) refaite(s), ${orphelines.length} image(s) effacee(s)`
  + (pdfPerime ? `, PDF ${(bilanPdf.octets / 1e6).toFixed(1)} Mo (${bilanPdf.pages} pages, qualite ${bilanPdf.qualite}).` : ", PDF inchange."));
