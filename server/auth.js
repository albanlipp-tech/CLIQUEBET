'use strict';
const crypto = require('crypto');
const { get, run } = require('./db');
const { now, nowIso } = require('./time');

const COOKIE = 'cb_session';
const SESSION_DAYS = 180;

// scrypt asynchrone : le hachage tourne hors du fil principal, le serveur reste réactif sous forte affluence
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(String(pw), salt, 64, (e, k) => (e ? rej(e) : res(k))));
// Le hachage coûte cher exprès : on le fait passer par un guichet (4 à la fois, file bornée)
// pour qu'une rafale de connexions ne paralyse ni les fichiers ni le reste du serveur.
let hashing = 0;
const waiting = [];
async function gate(fn) {
  if (hashing >= 4) {
    if (waiting.length >= 300) { const e = new Error('Trop de connexions en même temps. Réessaie dans un instant.'); e.status = 503; throw e; }
    await new Promise((r) => waiting.push(r));
  }
  hashing++;
  try { return await fn(); } finally { hashing--; const next = waiting.shift(); if (next) next(); }
}
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = await gate(() => scrypt(pw, salt));
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
async function verifyPassword(pw, stored) {
  const [algo, saltHex, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
  const hash = await gate(() => scrypt(pw, Buffer.from(saltHex, 'hex')));
  const ref = Buffer.from(hashHex, 'hex');
  return hash.length === ref.length && crypto.timingSafeEqual(hash, ref);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(now() + SESSION_DAYS * 86400e3).toISOString();
  run('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES(?,?,?,?)', sha(token), userId, nowIso(), exp);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_DAYS * 86400e3, path: '/' });
}
// Changement de mot de passe : toutes les autres sessions du compte sont fermées
function revokeOthers(req, userId) {
  const token = parseCookies(req)[COOKIE];
  run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, token ? sha(token) : '');
}
const purgeSessions = () => run('DELETE FROM sessions WHERE expires_at < ?', nowIso()).changes;
function destroySession(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
  res.clearCookie(COOKIE, { path: '/' });
}

function loadUser(req, _res, next) {
  const token = parseCookies(req)[COOKIE];
  if (token) {
    const row = get(
      `SELECT u.id, u.username, u.emoji, u.is_admin, u.created_at, u.fav_team, u.photo, u.tv_delay FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`, sha(token), nowIso());
    if (row) req.user = { id: row.id, username: row.username, emoji: row.emoji, isAdmin: !!row.is_admin, createdAt: row.created_at, favTeam: row.fav_team || null, photo: row.photo ? `/avatars/${row.photo}.jpg` : null, tvDelay: row.tv_delay || 0 };
  }
  next();
}
const requireAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Connecte-toi pour continuer.' }));
const requireAdmin = (req, res, next) => (req.user && req.user.isAdmin ? next() : res.status(403).json({ error: 'Réservé à l\'administrateur de la plateforme.' }));

// Anti brute-force tout simple, en mémoire
const attempts = new Map();
function rateLimit(key, max = 10, windowMs = 10 * 60e3) {
  const t = Date.now();
  const a = (attempts.get(key) || []).filter((x) => t - x < windowMs);
  const ok = a.length < max;
  if (ok) a.push(t); // une fois le plafond atteint, la liste ne grossit plus
  attempts.set(key, a);
  // Trop de clés : on purge celles qui ont expiré (un attaquant ne peut pas remettre les compteurs à zéro)
  if (attempts.size > 50000) { for (const [k, v] of attempts) if (t - v[v.length - 1] > windowMs) attempts.delete(k); if (attempts.size > 200000) attempts.clear(); }
  return ok;
}

const randomCode = (n = 8) => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(n), (b) => abc[b % abc.length]).join('');
};

module.exports = { hashPassword, verifyPassword, createSession, destroySession, revokeOthers, purgeSessions, loadUser, requireAuth, requireAdmin, rateLimit, randomCode };
