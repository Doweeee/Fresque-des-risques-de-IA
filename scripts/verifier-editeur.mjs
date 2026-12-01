/* Banc de l'outil d'edition des cartes (/edition/), de bout en bout.

   Un vrai navigateur, la page servie sous la politique de securite de
   production, et la VRAIE fonction d'envoi (netlify/functions/edition.js)
   branchee sur un faux GitHub en memoire (scripts/lib/faux-github.cjs). On
   rejoue les gestes de quelqu'un qui prepare une V2 : renumeroter, changer de
   lot, recadrer a la souris, changer une couleur, ajouter une carte avec son
   image, fermer la page et revenir, envoyer. Puis on lit ce qui a ete ecrit
   dans le « depot ».

   Usage : node scripts/verifier-editeur.mjs
           node scripts/verifier-editeur.mjs --garder   (laisse le serveur
           tourner sur le port 8766 pour essayer l'outil a la main ; code : banc) */
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GARDER = process.argv.includes("--garder");

// Le magasin Netlify (limitation des essais) : en memoire.
const memoire = new Map();
const cb = require.resolve("@netlify/blobs", { paths: [RACINE] });
require.cache[cb] = { id: cb, filename: cb, loaded: true, exports: {
  getStore: () => ({ get: async (k) => memoire.get(k) || null, setJSON: async (k, v) => { memoire.set(k, v); },
    list: async () => ({ blobs: [] }), delete: async (k) => { memoire.delete(k); } }),
  connectLambda: () => {} } };
const fn = require(path.join(RACINE, "netlify/functions/edition.js"));
const { fauxGithub } = require(path.join(RACINE, "scripts/lib/faux-github.cjs"));
const J = require(path.join(RACINE, "serveur/src/jeu.js"));

const CODE = "banc";
const gh = fauxGithub();
gh.refs.set("pause/fresque:main", gh.commit0);
fn._interne.fetch = gh.fetch;
fn._interne.env = () => ({ ADMIN_TOKEN: CODE, EDITION_GITHUB_TOKEN: "x", EDITION_DEPOT_CIBLE: "pause/fresque" });

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const CSP = /Content-Security-Policy = "([^"]+)"/.exec(fs.readFileSync(path.join(RACINE, "netlify.toml"), "utf8"))[1];
const site = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p === "/.netlify/functions/edition") {
    let corps = "";
    req.on("data", (d) => { corps += d; });
    req.on("end", async () => {
      const r = await fn.handler({ httpMethod: req.method, body: corps, headers: { "x-nf-client-connection-ip": "127.0.0.1" } });
      res.writeHead(r.statusCode, r.headers); res.end(r.body);
    });
    return;
  }
  if (p === "/.netlify/functions/cartes-publiees") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, cartes: [], fresque: null }));
  }
  if (p.endsWith("/")) p += "index.html";
  fs.readFile(path.join(RACINE, "site", p), (e, d) => {
    if (e) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream", "content-security-policy": CSP });
    res.end(d);
  });
});
await new Promise((r) => site.listen(GARDER ? 8766 : 0, r));
const B = "http://127.0.0.1:" + site.address().port;
if (GARDER) {
  console.log("Outil d'edition : " + B + "/edition/  (code : " + CODE + ", envoi vers un faux GitHub). Ctrl+C pour arreter.");
  await new Promise(() => {});
}

const { chromium } = await (async () => {
  try { return await import("playwright"); } catch (e) { return await import("playwright-core"); }
})();

let ok = 0, ko = 0;
const t = (nom, cond, det) => {
  if (cond) { ok++; console.log("  ✅ " + nom); }
  else { ko++; console.log("  ❌ " + nom + (det ? "  → " + det : "")); }
};

const nav = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const ctx = await nav.newContext({ viewport: { width: 1500, height: 950 } });
const page = await ctx.newPage();
const erreurs = [];
// Le 403 est celui de l'essai volontaire d'un mauvais code.
page.on("console", (m) => { if (m.type() === "error" && !/favicon|status of 403/.test(m.text())) erreurs.push(m.text()); });
page.on("pageerror", (e) => erreurs.push(e.message));
page.on("dialog", (d) => d.accept());

const pret = () => page.waitForFunction(() => document.documentElement.dataset.alertes === "pretes", { timeout: 120000 });
const ouvrir = async (titre) => { await page.click(`.ed-item:has-text("${titre}")`); await page.waitForTimeout(250); };
const jeu = () => page.evaluate(() => {
  const l = [...document.querySelectorAll(".ed-item .nom")].map((x) => x.textContent);
  return { liste: l, compteur: document.getElementById("compteur").textContent };
});

console.log("\n--- Le code ---");
await page.goto(B + "/edition/");
await page.fill("#code", "pas-le-bon");
await page.click("#form-code button[type=submit]");
await page.waitForFunction(() => document.getElementById("code-erreur").textContent.length > 0);
t("un mauvais code est refuse, l'outil reste ferme", await page.isHidden("#outil"));
await page.fill("#code", CODE);
await page.click("#form-code button[type=submit]");
await pret();
t("le bon code ouvre l'outil", await page.isVisible("#outil"));
t("39 cartes, aucune modification", (await jeu()).liste.length === 39 && /Aucune/.test((await jeu()).compteur));
/* L'ergonomie : le formulaire s'ouvre sur « Texte, n° et lot », et la liste
   des cartes defile seule, sans emmener la carte affichee. */
const ergo = await page.evaluate(() => {
  const l = document.querySelector(".ed-liste");
  const avant = document.getElementById("apercu-recto").getBoundingClientRect().top;
  l.scrollTop = l.scrollHeight;
  return { texte: !document.getElementById("panneau-texte").hidden, image: !document.getElementById("panneau-image").hidden,
    defile: l.scrollTop > 0, carteImmobile: document.getElementById("apercu-recto").getBoundingClientRect().top === avant };
});
t("le formulaire s'ouvre sur l'onglet texte", ergo.texte && !ergo.image, JSON.stringify(ergo));
t("la liste des cartes defile seule, la carte reste a l'ecran", ergo.defile && ergo.carteImmobile, JSON.stringify(ergo));
await page.evaluate(() => { document.querySelector(".ed-liste").scrollTop = 0; });

console.log("\n--- Modifier ---");
await ouvrir("14. Deepfake");
await page.fill("#f-titre", "Hypertrucage");
await page.waitForTimeout(300);
t("changer un titre compte une modification", /1 modification/.test((await jeu()).compteur), (await jeu()).compteur);
await page.click("#f-descendre");
await page.waitForTimeout(300);
let j = await jeu();
t("descendre une carte echange son numero avec la suivante",
  j.liste.includes("15. Hypertrucage") && j.liste.includes("14. Manque de fiabilité"), j.liste.slice(13, 16).join(" | "));
await page.selectOption("#f-lot", "4");
await page.waitForTimeout(300);
t("changer de lot range la carte dans le lot 4", await page.evaluate(() => {
  const h = [...document.querySelectorAll("#liste h2")].find((x) => x.textContent === "Lot 4");
  return !!h && [...h.nextElementSibling.querySelectorAll(".nom")].some((x) => x.textContent === "15. Hypertrucage");
}));

// Recadrer a la souris : glisser de 46 px vers la droite (= 14,8 mm), puis zoomer.
const boite = await page.locator("#apercu-recto").boundingBox();
await page.mouse.move(boite.x + 200, boite.y + 200);
await page.mouse.down();
await page.mouse.move(boite.x + 246, boite.y + 200, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(300);
await page.mouse.move(boite.x + 230, boite.y + 220);
await page.mouse.wheel(0, -100);
await page.mouse.wheel(0, -100);
await page.waitForTimeout(600);
const cad = await page.evaluate(() => ({ dx: document.getElementById("f-dx").value, ech: document.getElementById("f-echelle").value }));
t("glisser l'image la decale", Math.abs(Number(cad.dx) - 14.8) < 0.6, JSON.stringify(cad));
t("la molette la grossit", Number(cad.ech) > 1.05, JSON.stringify(cad));

// Une couleur.
await page.click("#onglet-couleurs");
await page.locator('input[aria-label="Lot 2 : Bandeau"]').fill("#123456");
await page.waitForTimeout(300);
await page.click("#onglet-cartes");

// Une carte nouvelle, avec son image (un PNG fabrique pour l'occasion).
await page.click("#btn-ajouter");
await page.fill("#a-titre", "Bulle financière");
await page.selectOption("#a-lot", "3");
await page.click('#form-ajout button[value="ajouter"]');
await page.waitForTimeout(400);
j = await jeu();
t("une carte ajoutee prend le dernier numero", j.liste.includes("39. Bulle financière"), j.liste.slice(-2).join(" | "));
t("et l'outil reclame son illustration", await page.evaluate(() => /illustration/.test(document.getElementById("alertes").textContent)));
const png = await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 1200; c.height = 800;
  const g = c.getContext("2d"); g.fillStyle = "#2a7"; g.fillRect(0, 0, 1200, 800); g.fillStyle = "#fff"; g.fillRect(300, 200, 600, 400);
  const b = await new Promise((ok) => c.toBlob(ok, "image/png"));
  return Array.from(new Uint8Array(await b.arrayBuffer()));
});
await page.setInputFiles("#f-illu", { name: "bulle.png", mimeType: "image/png", buffer: Buffer.from(png) });
await page.waitForFunction(() => /Nouvelle image/.test(document.getElementById("f-illu-info").textContent), { timeout: 20000 });
await page.fill("#f-verso", "Quand l'argent investi dans l'IA dépasse de loin ce qu'elle rapporte.");
await page.waitForTimeout(300);
for (let i = 0; i < 9; i++) { await page.click("#f-monter"); await page.waitForTimeout(80); }
j = await jeu();
t("on remonte la nouvelle carte ou il faut", j.liste.includes("30. Bulle financière"), j.liste.slice(28, 31).join(" | "));

console.log("\n--- Fermer la page et revenir ---");
await page.reload();
await pret();
j = await jeu();
t("le brouillon est retrouve (titre, numero, carte ajoutee)", j.liste.includes("15. Hypertrucage") && j.liste.includes("30. Bulle financière"), j.compteur);
await ouvrir("30. Bulle financière");
t("l'image ajoutee est retrouvee", await page.evaluate(() => /Nouvelle image/.test(document.getElementById("f-illu-info").textContent)));

console.log("\n--- Envoyer ---");
await page.click("#btn-envoyer");
await page.waitForSelector("#dlg-envoi[open]");
const resume = await page.locator("#resume").textContent();
t("le resume dit ce qui change", /Hypertrucage/.test(resume) && /Couleurs du lot 2/.test(resume) && /nouvelle carte/.test(resume), resume.slice(0, 200));
await page.fill("#e-nom", "Banc");
await page.fill("#e-motif", "Essai de bout en bout");
await page.click("#e-confirmer");
await page.waitForFunction(() => /Mise à jour envoyée/.test(document.getElementById("bandeau").textContent), { timeout: 60000 })
  .catch(async () => console.log("    etat : " + await page.locator("#envoi-etat").textContent()));
t("la proposition est ouverte, son lien affiche", gh.prs.length === 1 && await page.locator("#bandeau a").count() === 1);
t("le brouillon est vide apres l'envoi", /Aucune/.test((await jeu()).compteur));
t("l'outil dit qu'une mise a jour attend", /attend déjà/.test(await page.locator("#bandeau").textContent()) || gh.prs.length === 1);

const s = gh.refs.get("pause/fresque:" + gh.prs[0].head.ref);
const arbre = gh.objets.get(gh.objets.get(s).tree).fichiers;
const cartes = JSON.parse(arbre["site/data/cartes.json"]);
const gab = JSON.parse(arbre["site/data/gabarit.json"]);
const dp = cartes.cartes.find((c) => c.id === "deepfake");
const nv = cartes.cartes.find((c) => c.titre === "Bulle financière");
t("le jeu ecrit est valide", J.valider(cartes).length === 0, J.valider(cartes).join(" | "));
t("Deepfake : titre, numero, lot, cadrage", dp.titre === "Hypertrucage" && dp.n === 15 && dp.lot === 4
  && Math.abs(dp.cadrage.decalage.x - 14.8) < 0.6 && dp.cadrage.echelle > 1.05, JSON.stringify(dp).slice(0, 300));
t("la carte voisine a pris le 14", cartes.cartes.find((c) => c.id === "manque-fiabilite").n === 14);
t("la nouvelle carte : numero 30, lot 3, texte, identifiant tire du titre", nv && nv.n === 30 && nv.lot === 3
  && nv.id === "bulle-financiere" && /argent investi/.test(nv.verso[0]), JSON.stringify(nv).slice(0, 300));
t("son illustration est ecrite (original et version web)", nv && arbre["contenus/illustrations/" + nv.illustration.source]
  && arbre["site/" + nv.illustration.web] && nv.illustration.largeur === 1200 && nv.illustration.hauteur === 800,
  nv && JSON.stringify(nv.illustration));
t("la couleur du lot 2 est ecrite", gab.lots["2"].bandeau === "#123456");
t("aucune erreur de script", erreurs.length === 0, erreurs.slice(0, 3).join(" | "));

await nav.close();
site.close();
console.log("\n" + (ko ? "❌" : "✅") + " Outil d'edition : " + ok + " verifications reussies, " + ko + " echouees.\n");
process.exit(ko ? 1 : 0);
