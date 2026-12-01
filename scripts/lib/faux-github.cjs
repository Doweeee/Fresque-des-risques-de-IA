/* FAUX GITHUB EN MEMOIRE, pour les bancs de l'outil d'edition
   (scripts/verifier-envoi-edition.cjs, scripts/verifier-editeur.mjs).
   Il connait juste ce que netlify/functions/edition.js demande : lire un
   fichier, une branche, un commit ; creer blobs, arbres, commits, branches et
   propositions. Son depot de depart est celui du disque. */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const RACINE = path.resolve(__dirname, "..", "..");
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
function fauxGithub() {
  const objets = new Map();          // sha -> { type, ... }
  const refs = new Map();            // "depot:branche" -> sha du commit
  const prs = [];
  const appels = [];
  // L'etat initial : les fichiers du depot, dans un commit.
  const fichiers = {};
  for (const p of ["site/data/cartes.json", "site/data/gabarit.json", "site/data/fresque-reference.json"]) {
    fichiers[p] = fs.readFileSync(path.join(RACINE, p));
  }
  const cartes = JSON.parse(fichiers["site/data/cartes.json"]);
  for (const c of cartes.cartes) {
    fichiers["contenus/illustrations/" + c.illustration.source] = Buffer.from("original " + c.id);
    fichiers["site/" + c.illustration.web] = Buffer.from("web " + c.id);
  }
  const arbreSha = sha("arbre0");
  objets.set(arbreSha, { type: "tree", fichiers });
  const commit0 = sha("commit0");
  objets.set(commit0, { type: "commit", tree: arbreSha, parents: [] });

  const etat = { objets, refs, prs, appels, commit0 };
  etat.fetch = async (url, opt) => {
    const u = new URL(url);
    const methode = opt.method;
    const corps = opt.body ? JSON.parse(opt.body) : null;
    appels.push(methode + " " + u.pathname);
    const rep = (statut, d) => ({ ok: statut < 300, status: statut, text: async () => JSON.stringify(d) });
    let r;
    if ((r = /^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/.exec(u.pathname)) && methode === "GET") {
      const ref = u.searchParams.get("ref");
      const c = objets.get(refs.get(r[1] + ":" + ref) || ref);
      const f = c && objets.get(c.tree).fichiers[decodeURIComponent(r[2])];
      return f ? rep(200, { content: f.toString("base64") }) : rep(404, { message: "Not Found" });
    }
    if ((r = /^\/repos\/([^/]+\/[^/]+)\/git\/ref\/heads\/(.+)$/.exec(u.pathname))) {
      const s = refs.get(r[1] + ":" + r[2]);
      return s ? rep(200, { object: { sha: s } }) : rep(404, { message: "Not Found" });
    }
    if ((r = /^\/repos\/([^/]+\/[^/]+)\/git\/commits\/([0-9a-f]+)$/.exec(u.pathname))) {
      const c = objets.get(r[2]);
      return c ? rep(200, { sha: r[2], tree: { sha: c.tree } }) : rep(404, { message: "Not Found" });
    }
    if (/\/git\/blobs$/.test(u.pathname)) {
      const b = Buffer.from(corps.content, "base64"); const s = sha("blob" + b.toString("base64"));
      objets.set(s, { type: "blob", contenu: b });
      return rep(201, { sha: s });
    }
    if (/\/git\/trees$/.test(u.pathname)) {
      const base = objets.get(corps.base_tree);
      if (!base) return rep(422, { message: "base_tree inconnu" });
      const f = Object.assign({}, base.fichiers);
      for (const e of corps.tree) {
        if (e.path.includes("..") || e.path.startsWith("/")) return rep(422, { message: "chemin" });
        if (e.content !== undefined) f[e.path] = Buffer.from(e.content);
        else if (e.sha === null) delete f[e.path];
        else { const o = objets.get(e.sha); if (!o) return rep(422, { message: "blob inconnu" }); f[e.path] = o.contenu; }
      }
      const s = sha("arbre" + objets.size);
      objets.set(s, { type: "tree", fichiers: f });
      return rep(201, { sha: s });
    }
    if (/\/git\/commits$/.test(u.pathname)) {
      const s = sha("commit" + objets.size);
      objets.set(s, { type: "commit", tree: corps.tree, parents: corps.parents, message: corps.message });
      return rep(201, { sha: s });
    }
    if ((r = /^\/repos\/([^/]+\/[^/]+)\/git\/refs$/.exec(u.pathname))) {
      refs.set(r[1] + ":" + corps.ref.replace("refs/heads/", ""), corps.sha);
      return rep(201, {});
    }
    if (/\/merge-upstream$/.test(u.pathname)) return rep(200, {});
    if ((r = /^\/repos\/([^/]+\/[^/]+)\/pulls$/.exec(u.pathname))) {
      if (methode === "GET") return rep(200, prs.filter((p) => p.state === "open"));
      const p = { number: prs.length + 1, html_url: "https://github.com/" + r[1] + "/pull/" + (prs.length + 1),
        title: corps.title, body: corps.body, state: "open", head: { ref: corps.head.split(":").pop() }, headBrut: corps.head };
      prs.push(p);
      return rep(201, p);
    }
    return rep(404, { message: "route inconnue " + methode + " " + u.pathname });
  };
  return etat;
}


module.exports = { fauxGithub };
