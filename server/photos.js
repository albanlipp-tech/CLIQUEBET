'use strict';
// Photos de profil. Le navigateur recadre et réduit l'image (256 px) avant l'envoi ; le serveur ne fait confiance à rien :
// il vérifie que c'est un vrai JPEG de petite taille et le réécrit sans aucune métadonnée (pas d'EXIF, donc pas de position GPS).
// La photo n'est montrée qu'aux membres de tes cliques : son adresse contient un jeton impossible à deviner.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DB_FILE, get, run } = require('./db');

const DIR = path.join(process.env.DATA_DIR || path.dirname(DB_FILE), 'avatars');
const MAX_BYTES = 150 * 1024, MAX_SIDE = 512, MIN_SIDE = 48;
const bad = (msg) => { const e = new Error(msg); e.status = 400; return e; };

// Ne garde que les segments nécessaires à l'affichage ; tout le reste (EXIF, commentaires, données après la fin) est jeté.
function cleanJpeg(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) throw bad('Image illisible : envoie une photo JPEG.');
  const out = [Buffer.from([0xff, 0xd8])];
  const KEEP = new Set([0xe0, 0xdb, 0xc0, 0xc1, 0xc2, 0xc4, 0xdd]);
  let pos = 2, w = 0, h = 0, scans = 0, ended = false;
  while (pos + 1 < buf.length) {
    if (buf[pos] !== 0xff) throw bad('Image illisible.');
    while (buf[pos + 1] === 0xff && pos + 2 < buf.length) pos++; // octets de remplissage
    const marker = buf[pos + 1];
    if (marker === 0xd9) { out.push(Buffer.from([0xff, 0xd9])); ended = true; break; }
    if (pos + 3 >= buf.length) throw bad('Image illisible.');
    const len = buf.readUInt16BE(pos + 2);
    if (len < 2 || pos + 2 + len > buf.length) throw bad('Image illisible.');
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) { h = buf.readUInt16BE(pos + 5); w = buf.readUInt16BE(pos + 7); }
    if (marker === 0xda) {
      // Début d'un balayage : l'en-tête puis les données compressées jusqu'au prochain vrai marqueur
      let end = pos + 2 + len;
      while (end + 1 < buf.length) {
        if (buf[end] === 0xff && buf[end + 1] !== 0x00 && !(buf[end + 1] >= 0xd0 && buf[end + 1] <= 0xd7)) break;
        end++;
      }
      out.push(buf.subarray(pos, end));
      pos = end; scans++;
      continue;
    }
    if (KEEP.has(marker)) out.push(buf.subarray(pos, pos + 2 + len));
    pos += 2 + len;
  }
  if (!ended || !scans || !w || !h) throw bad('Image illisible.');
  if (w > MAX_SIDE || h > MAX_SIDE || w < MIN_SIDE || h < MIN_SIDE) throw bad('Image trop grande ou trop petite.');
  return { data: Buffer.concat(out), w, h };
}

const fileOf = (token) => path.join(DIR, `${token}.jpg`);
const urlOf = (token) => (token ? `/avatars/${token}.jpg` : null);
function unlink(token) { if (token && /^[0-9a-f]{24}$/.test(token)) { try { fs.unlinkSync(fileOf(token)); } catch { /* déjà supprimée */ } } }

function save(userId, dataUrl) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw bad('Image illisible : envoie une photo JPEG.');
  if (m[1].length > MAX_BYTES * 1.4) throw bad('Photo trop lourde.');
  const { data } = cleanJpeg(Buffer.from(m[1], 'base64'));
  if (data.length > MAX_BYTES) throw bad('Photo trop lourde.');
  const token = crypto.randomBytes(12).toString('hex');
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(fileOf(token), data, { mode: 0o644 });
  const old = (get('SELECT photo FROM users WHERE id = ?', userId) || {}).photo;
  run('UPDATE users SET photo = ? WHERE id = ?', token, userId);
  unlink(old);
  return urlOf(token);
}
function remove(userId) {
  const old = (get('SELECT photo FROM users WHERE id = ?', userId) || {}).photo;
  run('UPDATE users SET photo = NULL WHERE id = ?', userId);
  unlink(old);
}
// Photos visibles par un joueur : la sienne et celles des membres de ses cliques
function visibleTo(userId) {
  const out = {};
  const rows = require('./db').all(
    `SELECT u.id, u.photo FROM users u WHERE u.photo IS NOT NULL AND (u.id = ? OR u.id IN (
       SELECT b.user_id FROM league_members a JOIN league_members b ON b.league_id = a.league_id WHERE a.user_id = ?))`, userId, userId);
  for (const r of rows) out[r.id] = urlOf(r.photo);
  return out;
}

module.exports = { DIR, cleanJpeg, save, remove, urlOf, visibleTo };
