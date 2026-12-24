'use strict';
// Cliques privées : création, invitation, cagnotte. Chaque joueur reste dans la compétition globale.
const crypto = require('crypto');
const { get, all, run, tx, getConfig } = require('./db');
const { nowIso } = require('./time');
const board = require('./board');

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };

const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomCode = (n = 6) => Array.from(crypto.randomBytes(n), (b) => ABC[b % ABC.length]).join('');
const clean = (s, max) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, max);
const normCode = (c) => String(c || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);

// Idées de lots (≈ 70 €) proposées aux joueurs
const WISHES = [
  { key: 'maillot', label: 'Le maillot de mon club', emoji: '👕' },
  { key: 'amazon', label: 'Carte cadeau Amazon', emoji: '🎁' },
  { key: 'resto', label: 'Un resto offert par la clique', emoji: '🍽️' },
  { key: 'places', label: 'Des places pour un match', emoji: '🎟️' },
  { key: 'sport', label: 'Carte cadeau sport (Decathlon, Nike…)', emoji: '👟' },
  { key: 'culture', label: 'Carte cadeau culture (Fnac…)', emoji: '🎧' },
  { key: 'jeu', label: 'Un jeu vidéo de foot', emoji: '🎮' },
  { key: 'abo', label: 'Quelques mois d\'abonnement foot (Ligue 1+)', emoji: '📺' },
];

const memberOf = (leagueId, userId) => get('SELECT * FROM league_members WHERE league_id = ? AND user_id = ?', leagueId, userId);
function mustBeMember(leagueId, userId) {
  const lg = get('SELECT * FROM leagues WHERE id = ?', leagueId);
  if (!lg || !memberOf(lg.id, userId)) fail(404, 'Clique introuvable.');
  return lg;
}
const idsOf = (leagueId) => all('SELECT user_id FROM league_members WHERE league_id = ?', leagueId).map((r) => r.user_id);
// Deux joueurs partagent-ils au moins une clique ? (espionnage, paris de saison…)
const shareLeague = (a, b) => !!get('SELECT 1 AS x FROM league_members x JOIN league_members y ON y.league_id = x.league_id WHERE x.user_id = ? AND y.user_id = ? LIMIT 1', a, b);

function listFor(userId) {
  return all(
    `SELECT l.id, l.name, l.code, l.prize, l.owner_id AS ownerId, l.pot_target AS potTarget, l.pot_link AS potLink, l.forfeit,
            (SELECT COUNT(*) FROM league_members x WHERE x.league_id = l.id) AS size
     FROM leagues l JOIN league_members lm ON lm.league_id = l.id WHERE lm.user_id = ? ORDER BY lm.joined_at, l.id`, userId);
}

function create(user, body) {
  const cfg = getConfig();
  const name = clean(body.name, 40);
  if (name.length < 2) fail(400, 'Donne un nom à ta clique (2 caractères minimum).');
  if (listFor(user.id).length >= cfg.maxLeaguesPerUser) fail(400, `Tu participes déjà à ${cfg.maxLeaguesPerUser} cliques, c'est le maximum.`);
  return tx(() => {
    let code;
    do { code = randomCode(); } while (get('SELECT 1 AS x FROM leagues WHERE code = ?', code));
    const id = Number(run('INSERT INTO leagues(name, code, owner_id, prize, created_at) VALUES(?,?,?,?,?)', name, code, user.id, clean(body.prize, 300), nowIso()).lastInsertRowid);
    run('INSERT INTO league_members(league_id, user_id, joined_at) VALUES(?,?,?)', id, user.id, nowIso());
    return { id, code };
  });
}

// Aperçu public d'une invitation (page d'accueil personnalisée)
// Seuls les classements de la clique touchée sont recalculés, pas le classement global
const dropLeague = (id) => { board.drop(`lb:${id}:`); board.drop(`duels:${id}`); };
function invitePreview(code, by) {
  const lg = get('SELECT l.id, l.name, l.prize, l.forfeit, u.username AS owner, u.emoji AS ownerEmoji FROM leagues l LEFT JOIN users u ON u.id = l.owner_id WHERE l.code = ?', normCode(code));
  if (!lg) return null;
  const size = get('SELECT COUNT(*) AS c FROM league_members WHERE league_id = ?', lg.id).c;
  const inviter = by ? get('SELECT u.username, u.emoji FROM users u JOIN league_members lm ON lm.user_id = u.id WHERE u.id = ? AND lm.league_id = ?', Number(by), lg.id) : null;
  const emojis = all('SELECT u.emoji FROM league_members lm JOIN users u ON u.id = lm.user_id WHERE lm.league_id = ? ORDER BY lm.joined_at LIMIT 8', lg.id).map((u) => u.emoji || '⚽');
  const next = get(`SELECT matchday, MIN(kickoff) AS kickoff, COUNT(*) AS n FROM matches WHERE status = 'scheduled' AND kickoff > ? AND matchday = (SELECT matchday FROM matches WHERE status = 'scheduled' AND kickoff > ? ORDER BY kickoff LIMIT 1)`, nowIso(), nowIso());
  return { name: lg.name, prize: lg.prize, forfeit: lg.forfeit || '', owner: lg.owner, size, emojis, next: next && next.kickoff ? next : null, full: size >= getConfig().maxLeagueSize, inviter: inviter ? inviter.username : lg.owner, inviterEmoji: inviter ? inviter.emoji : lg.ownerEmoji };
}

function join(user, code, by) {
  const cfg = getConfig();
  const lg = get('SELECT * FROM leagues WHERE code = ?', normCode(code));
  if (!lg) fail(404, 'Code d\'invitation inconnu. Vérifie-le auprès de ton pote.');
  return tx(() => {
    if (memberOf(lg.id, user.id)) return { id: lg.id, name: lg.name, already: true };
    if (get('SELECT COUNT(*) AS c FROM league_members WHERE league_id = ?', lg.id).c >= cfg.maxLeagueSize) fail(409, `Cette clique est complète (${cfg.maxLeagueSize} joueurs).`);
    if (listFor(user.id).length >= cfg.maxLeaguesPerUser) fail(400, `Tu participes déjà à ${cfg.maxLeaguesPerUser} cliques, c'est le maximum.`);
    const inviter = by && Number(by) !== user.id && memberOf(lg.id, Number(by)) ? Number(by) : null;
    run('INSERT INTO league_members(league_id, user_id, joined_at, invited_by) VALUES(?,?,?,?)', lg.id, user.id, nowIso(), inviter);
    dropLeague(lg.id);
    return { id: lg.id, name: lg.name, inviter, ownerId: lg.owner_id };
  });
}

function detail(user, leagueId) {
  const lg = mustBeMember(leagueId, user.id);
  const members = board.membersOf(lg.id);
  const recruits = new Map();
  members.forEach((m) => { if (m.invitedBy) recruits.set(m.invitedBy, (recruits.get(m.invitedBy) || 0) + 1); });
  const n = members.length;
  return {
    id: lg.id, name: lg.name, code: lg.code, prize: lg.prize, forfeit: lg.forfeit, ownerId: lg.owner_id, createdAt: lg.created_at,
    isOwner: lg.owner_id === user.id, maxSize: getConfig().maxLeagueSize,
    members: members.map((m) => ({ id: m.id, username: m.username, emoji: m.emoji, favTeam: m.favTeam || null, joinedAt: m.joinedAt, invitedBy: m.invitedBy, recruits: recruits.get(m.id) || 0, wish: m.wish, paid: m.paid })),
    pot: {
      target: lg.pot_target, link: lg.pot_link,
      share: n && lg.pot_target ? Math.ceil((lg.pot_target / n) * 100) / 100 : 0,
      paid: members.filter((m) => m.paid > 0).length, confirmed: members.filter((m) => m.paid === 2).length,
    },
    wishes: WISHES,
  };
}

function update(user, leagueId, body) {
  const lg = mustBeMember(leagueId, user.id);
  if (lg.owner_id !== user.id) fail(403, 'Seul le créateur de la clique peut modifier ses réglages.');
  // Tout est validé avant la première écriture : un champ refusé ne laisse pas les autres enregistrés à moitié
  const set = {}; // colonne -> nouvelle valeur
  if (body.name !== undefined) { const v = clean(body.name, 40); if (v.length < 2) fail(400, 'Nom de clique trop court.'); set.name = v; }
  if (body.prize !== undefined) set.prize = clean(body.prize, 300);
  if (body.forfeit !== undefined) set.forfeit = clean(body.forfeit, 200);
  if (body.potTarget !== undefined) {
    const n = Math.round(Number(body.potTarget));
    if (!Number.isFinite(n) || n < 0 || n > 2000) fail(400, 'Budget de la cagnotte : entre 0 et 2000 €.');
    set.pot_target = n;
  }
  if (body.potLink !== undefined) {
    const u = String(body.potLink || '').trim().slice(0, 300);
    if (u && !/^https:\/\/[^\s<>"']+$/.test(u)) fail(400, 'Lien de cagnotte invalide : il doit commencer par https://');
    set.pot_link = u;
  }
  tx(() => {
    for (const [col, v] of Object.entries(set)) run(`UPDATE leagues SET ${col} = ? WHERE id = ?`, v, lg.id);
    if (body.regenerateCode) {
      let code;
      do { code = randomCode(); } while (get('SELECT 1 AS x FROM leagues WHERE code = ?', code));
      run('UPDATE leagues SET code = ? WHERE id = ?', code, lg.id);
    }
  });
  dropLeague(lg.id);
  return detail(user, lg.id);
}

// Chaque joueur choisit son lot et déclare sa participation ; le créateur confirme les paiements
function updateMember(user, leagueId, targetId, body) {
  const lg = mustBeMember(leagueId, user.id);
  const self = targetId === user.id, owner = lg.owner_id === user.id;
  if (!memberOf(lg.id, targetId)) fail(404, 'Joueur introuvable dans cette clique.');
  if (body.wish !== undefined) {
    if (!self) fail(403, 'Chacun choisit son propre lot.');
    run('UPDATE league_members SET wish = ? WHERE league_id = ? AND user_id = ?', clean(body.wish, 60), lg.id, targetId);
  }
  if (body.paid !== undefined) {
    const v = Number(body.paid);
    if (![0, 1, 2].includes(v)) fail(400, 'Statut de paiement invalide.');
    if (v === 2 && !owner) fail(403, 'Seul le créateur de la clique confirme les paiements.');
    if (!self && !owner) fail(403, 'Tu ne peux modifier que ta propre participation.');
    run('UPDATE league_members SET paid = ? WHERE league_id = ? AND user_id = ?', v, lg.id, targetId);
  }
  return detail(user, lg.id);
}

// Quitter une clique (ou en retirer un joueur, pour le créateur)
function removeMember(user, leagueId, targetId) {
  const lg = mustBeMember(leagueId, user.id);
  if (targetId !== user.id && lg.owner_id !== user.id) fail(403, 'Seul le créateur de la clique peut retirer un joueur.');
  if (!memberOf(lg.id, targetId)) fail(404, 'Joueur introuvable dans cette clique.');
  return tx(() => {
    run('DELETE FROM league_members WHERE league_id = ? AND user_id = ?', lg.id, targetId);
    const left = all('SELECT user_id FROM league_members WHERE league_id = ? ORDER BY joined_at, user_id', lg.id);
    if (!left.length) run('DELETE FROM leagues WHERE id = ?', lg.id);
    else if (lg.owner_id === targetId) run('UPDATE leagues SET owner_id = ? WHERE id = ?', left[0].user_id, lg.id); // le plus ancien membre reprend la clique
    dropLeague(lg.id);
    return { ok: true, deleted: !left.length };
  });
}

module.exports = { HttpError, fail, WISHES, randomCode, normCode, listFor, idsOf, memberOf, mustBeMember, shareLeague, create, invitePreview, join, detail, update, updateMember, removeMember };
