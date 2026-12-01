/* Banc du rendu des cartes et de l'outil d'edition (/edition/).

   CE QUE CE BANC PROTEGE. Le gabarit V2 (assets/js/carte-rendu.js et
   assets/css/carte.css) dessine les cartes de l'outil d'edition, puis celles
   du PDF imprime et des images du site. Une carte cassee ici l'est partout.
   On verifie, dans un vrai navigateur et sous la MEME politique de securite
   qu'en production (`style-src 'self'` : un attribut `style=` y est ignore) :
     - chaque carte se dessine, recto et verso, avec la police du jeu ;
     - chaque illustration se charge (sinon le PDF partirait sans image) ;
     - la planche d'impression a le bon nombre de feuilles, au format A4, et
       une carte seule fait deux pages A6 ;
     - aucune violation de la politique de securite.
     - un verso trop long est reduit jusqu'a tenir (aucun ne deborde) ;
     - une impression tiree d'une version de test n'a pas de page en trop.

   Usage : node scripts/verifier-rendu-cartes.mjs */
import { fileURLToPath } from "node:url";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = await (async () => {
  try { return await import("playwright"); } catch (e) { return await import("playwright-core"); }
})();
const CARTES = JSON.parse(fs.readFileSync(path.join(RACINE, "site/data/cartes.json"), "utf8")).cartes;

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".woff2": "font/woff2" };
/* La politique de netlify.toml, lue dans le fichier : si elle change, le banc
   suit. */
const CSP = /Content-Security-Policy = "([^"]+)"/.exec(fs.readFileSync(path.join(RACINE, "netlify.toml"), "utf8"))[1];
const site = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  /* L'outil demande un code a sa fonction : ce banc ne regarde que le rendu,
     il repond « code bon, envoi non configure ». L'outil part alors des
     fichiers du site. */
  if (p === "/.netlify/functions/edition") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, envoi: false }));
  }
  if (p === "/.netlify/functions/cartes-publiees") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, cartes: [], fresque: null }));
  }
  if (p.endsWith("/")) p += "index.html";
  fs.readFile(path.join(RACINE, "site", p), (e, d) => {
    if (e) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream",
      "content-security-policy": CSP });
    res.end(d);
  });
});
await new Promise((r) => site.listen(0, r));
const B = "http://127.0.0.1:" + site.address().port;

let ok = 0, ko = 0;
const t = (nom, cond, det) => {
  if (cond) { ok++; console.log("  ✅ " + nom); }
  else { ko++; console.log("  ❌ " + nom + (det ? "  → " + det : "")); }
};

const nav = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const page = await nav.newPage({ viewport: { width: 1440, height: 900 } });
const csp = [], erreurs = [];
page.on("console", (m) => {
  if (m.type() !== "error") return;
  if (/Content Security Policy|Refused to/i.test(m.text())) csp.push(m.text());
  else erreurs.push(m.text());
});
page.on("pageerror", (e) => erreurs.push(e.message));

console.log("\n--- Les cartes ---");
await page.goto(B + "/edition/");
await page.fill("#code", "banc");
await page.click("#form-code button[type=submit]");
await page.waitForFunction(() => document.documentElement.dataset.alertes === "pretes", { timeout: 120000 });

const bilan = await page.evaluate(() => ({
  items: document.querySelectorAll(".ed-item").length,
  police: document.fonts.check("700 22pt 'IBM Plex Sans'") && document.fonts.check("400 15pt 'IBM Plex Sans'"),
  titreRecto: (document.querySelector("#apercu-recto .c-titre") || {}).textContent || "",
  versoP: document.querySelectorAll("#apercu-verso .v-texte p").length
}));
t(`les ${CARTES.length} cartes sont listees`, bilan.items === CARTES.length, String(bilan.items));
t("la police du jeu est chargee", bilan.police);
t("la carte ouverte a un titre et un verso", bilan.titreRecto.length > 0 && bilan.versoP > 0, JSON.stringify(bilan));

/* Toutes les alertes, carte par carte, calculees par l'outil lui-meme. */
const alertes = await page.evaluate(async () => {
  const [d, g] = await Promise.all([fetch("../data/cartes.json").then((r) => r.json()), fetch("../data/gabarit.json").then((r) => r.json())]);
  const out = {};
  for (const c of d.cartes) out[c.n] = await CarteRendu.alertes(c, g, "../");
  return out;
});
const images = Object.entries(alertes).filter(([, a]) => a.some((x) => /illustration/i.test(x)));
t("chaque illustration se charge", images.length === 0, images.map(([n, a]) => n + " : " + a.join(", ")).join(" ; "));
const titres = Object.entries(alertes).filter(([, a]) => a.some((x) => /titre/i.test(x)));
t("chaque titre tient sur deux lignes", titres.length === 0, titres.map(([n]) => n).join(", "));
const longs = Object.entries(alertes).filter(([, a]) => a.some((x) => /verso/i.test(x))).map(([n]) => n);
t("chaque verso tient sur sa carte (reduit si besoin)", longs.length === 0, longs.join(", "));
const reduits = await page.evaluate(async () => {
  const [d, g] = await Promise.all([fetch("../data/cartes.json").then((r) => r.json()), fetch("../data/gabarit.json").then((r) => r.json())]);
  const hote = document.createElement("div"); hote.className = "carte-mesure"; document.body.appendChild(hote);
  const out = [];
  for (const c of d.cartes) {
    const v = CarteRendu.verso(c, g); hote.appendChild(v);
    await CarteRendu.preparer(v, g);
    if (Number(v.dataset.tailleVerso) < g.tailleTexte) out.push(c.n + " (" + v.dataset.tailleVerso + " pt)");
  }
  hote.remove();
  return out;
});
console.log("  ℹ️  versos reduits pour tenir : " + (reduits.join(", ") || "aucun"));

/* Le style pose par le script arrive-t-il, sous la CSP ? Les couleurs du lot
   et le placement de l'illustration passent par des variables CSS. */
const style = await page.evaluate(() => {
  const r = document.querySelector("#apercu-recto .carte");
  const cs = getComputedStyle(r.querySelector(".c-bandeau-fond"));
  return { bandeau: cs.backgroundColor, haut: getComputedStyle(r.querySelector(".c-illu")).getPropertyValue("--haut-illu") };
});
t("les couleurs du lot s'appliquent malgre la CSP", style.bandeau !== "rgba(0, 0, 0, 0)" && style.bandeau !== "", style.bandeau);
t("l'illustration est placee sous le bandeau mesure", /mm$/.test(style.haut.trim()), style.haut);

/* LA CARTE NE DOIT RIEN HERITER DE LA PAGE. L'outil d'edition definit sa
   propre variable « --fond » : la carte la lisait, et toutes les illustrations
   sans fond choisi prenaient le beige de la page, le noir de la carte
   apparaissant en liseré a l'impression. On repeint la page en rouge : la
   carte ne doit pas bouger. */
const fonds = await page.evaluate(async () => {
  document.documentElement.style.setProperty("--fond", "#ff0000");
  const [d, g] = await Promise.all([fetch("../data/cartes.json").then((r) => r.json()), fetch("../data/gabarit.json").then((r) => r.json())]);
  const hote = document.createElement("div"); hote.className = "carte-mesure"; document.body.appendChild(hote);
  const lire = (c) => { const r = CarteRendu.recto(c, g, "../"); hote.appendChild(r);
    return { illu: getComputedStyle(r.querySelector(".c-illu")).backgroundColor, carte: getComputedStyle(r).backgroundColor, voulu: c.cadrage.fond || null }; };
  const sans = lire(d.cartes.find((c) => !c.cadrage.fond));
  const avec = lire(d.cartes.find((c) => c.cadrage.fond));
  hote.remove(); document.documentElement.style.removeProperty("--fond");
  return { sans, avec };
});
t("le fond d'illustration par defaut ne depend pas de la page", fonds.sans.illu === "rgb(244, 242, 239)" && fonds.sans.carte === fonds.sans.illu, JSON.stringify(fonds.sans));
t("un fond choisi s'applique a l'illustration et a la carte", fonds.avec.illu === fonds.avec.carte && fonds.avec.illu !== "rgb(244, 242, 239)", JSON.stringify(fonds.avec));

console.log("\n--- La vue d'ensemble ---");
await page.click("#onglet-couleurs");
const mur = await page.evaluate(() => {
  const b = [...document.querySelectorAll(".ed-mur-carte")];
  const r = b.map((x) => x.getBoundingClientRect());
  const chevauchent = r.some((a, i) => r.some((c, j) => j > i && a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1));
  return { n: b.length, hauteur: r[0] ? r[0].height : 0, chevauchent };
});
t("toutes les cartes y sont", mur.n === CARTES.length, String(mur.n));
t("elles ont une taille et ne se chevauchent pas", mur.hauteur > 100 && !mur.chevauchent, JSON.stringify(mur));

console.log("\n--- L'apercu PDF ---");
/* On imprime COMME SUR UNE VERSION DE TEST, bandeau « Version de test »
   compris : sa place reservee en bas de page ajoutait une page blanche a la
   fin du PDF (assets/css/deploiement.css). */
await page.evaluate(() => new Promise((ok) => {
  document.documentElement.classList.add("avec-apercu");
  const l = document.createElement("link");
  l.rel = "stylesheet"; l.href = "/assets/css/deploiement.css"; l.onload = ok; l.onerror = ok;
  document.head.appendChild(l);
}));
await page.click("#onglet-cartes");
await page.click("#btn-pdf");
await page.check("input[name=imp-quoi][value=planche]");
await page.waitForFunction(() => document.documentElement.dataset.planche === "prete", { timeout: 120000 });
const feuilles = await page.evaluate(() => ({
  a4: document.querySelectorAll(".feuille-a4").length,
  cartes: document.querySelectorAll(".feuille-a4 .carte").length
}));
const attendues = Math.ceil(CARTES.length / 4) * 2;
t(`la planche a ${attendues} feuilles A4 (rectos et versos)`, feuilles.a4 === attendues, String(feuilles.a4));
t("chaque carte y est, recto et verso", feuilles.cartes === CARTES.length * 2, String(feuilles.cartes));
/* Le verso d'une carte doit tomber derriere elle en recto-verso « bord long » :
   sur la feuille des versos, les colonnes sont echangees. */
const miroir = await page.evaluate(() => {
  const f = document.querySelectorAll(".feuille-a4");
  const n = (el) => [...el.querySelectorAll(".bloc > *")].map((x) => x.dataset.n || "-");
  return { recto: n(f[0]), verso: n(f[1]) };
});
t("les versos sont en miroir pour le recto-verso bord long",
  miroir.verso.join() === [1, 0, 3, 2].map((k) => miroir.recto[k]).join(), JSON.stringify(miroir));

await page.emulateMedia({ media: "print" });
const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
const texte = pdf.toString("latin1");
const pages = (texte.match(/\/Type\s*\/Page[^s]/g) || []).length;
const boites = [...texte.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => [Math.round(+m[1]), Math.round(+m[2])]);
t(`le PDF de la planche fait ${attendues} pages`, pages === attendues, String(pages));
t("au format A4 paysage", boites.length > 0 && boites.every(([w, h]) => w === 842 && h === 595), JSON.stringify(boites.slice(0, 2)));

await page.emulateMedia({ media: "screen" });
await page.check("input[name=imp-quoi][value=carte]");
await page.waitForFunction(() => document.documentElement.dataset.planche === "prete" && document.querySelectorAll(".feuille-a6").length === 2);
await page.emulateMedia({ media: "print" });
const pdf6 = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1");
const boites6 = [...pdf6.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => [Math.round(+m[1]), Math.round(+m[2])]);
t("une carte seule fait deux pages A6", boites6.length === 2 && boites6.every(([w, h]) => w === 420 && h === 298), JSON.stringify(boites6));

console.log("\n--- Securite ---");
t("aucune violation de la politique de securite", csp.length === 0, csp.slice(0, 3).join(" | "));
t("aucune erreur de script", erreurs.length === 0, erreurs.slice(0, 3).join(" | "));

await nav.close();
site.close();
console.log("\n" + (ko ? "❌" : "✅") + " Rendu des cartes : " + ok + " verifications reussies, " + ko + " echouees.\n");
process.exit(ko ? 1 : 0);
