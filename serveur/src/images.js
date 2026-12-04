/* NATURE ET DIMENSIONS D'UNE IMAGE, lues dans ses octets (aucune I/O).

   La fonction d'envoi de l'outil d'edition recoit des images d'une page web.
   Elle ne croit pas ce que la page en dit : le format et la taille sont lus
   dans l'en-tete du fichier lui-meme. Un fichier qui n'est ni PNG, ni JPEG, ni
   WebP est refuse, quel que soit son nom. */
"use strict";

function png(b) {
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString("ascii", 12, 16) !== "IHDR") return null;
  return { type: "png", largeur: b.readUInt32BE(16), hauteur: b.readUInt32BE(20) };
}

function jpg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  var i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    var m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
    var l = b.readUInt16BE(i + 2);
    // Marqueurs SOF (debut d'image), hors DHT/JPG/DAC qui partagent la plage.
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { type: "jpg", largeur: b.readUInt16BE(i + 7), hauteur: b.readUInt16BE(i + 5) };
    }
    i += 2 + l;
  }
  return null;
}

function webp(b) {
  if (b.length < 30 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP") return null;
  var f = b.toString("ascii", 12, 16);
  if (f === "VP8X") return { type: "webp", largeur: 1 + b.readUIntLE(24, 3), hauteur: 1 + b.readUIntLE(27, 3) };
  if (f === "VP8 ") return { type: "webp", largeur: b.readUInt16LE(26) & 0x3fff, hauteur: b.readUInt16LE(28) & 0x3fff };
  if (f === "VP8L") {
    var v = b.readUInt32LE(21);
    return { type: "webp", largeur: (v & 0x3fff) + 1, hauteur: ((v >> 14) & 0x3fff) + 1 };
  }
  return null;
}

/* { type: "png"|"jpg"|"webp", largeur, hauteur } ou null. */
function lire(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  var r = png(buf) || jpg(buf) || webp(buf);
  return r && r.largeur > 0 && r.hauteur > 0 ? r : null;
}

module.exports = { lire: lire };
