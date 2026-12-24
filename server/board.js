'use strict';
// Classements : compétition globale (tous les joueurs) et cliques privées.
const { get, all, allIn, getConfig } = require('./db');
const { now } = require('./time');
const { predictionPoints } = require('./scoring');

function isStarted(m, t = now()) {
  if (m.status === 'live' || m.status === 'finished' || m.status === 'cancelled') return true;
  if (m.status === 'postponed') return false;
  return Date.parse(m.kickoff) <= t;
}
const hasScore = (m) => m.home_score != null && m.away_score != null && (m.status === 'live' || m.status === 'finished');

// Petit cache mémoire à durée de vie courte : les données communes à tous ne sont lues qu'une fois
const cache = new Map();
function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  const t = Date.now();
  if (hit && t - hit.at < ttlMs) return hit.v;
  const v = fn();
  // Trop d'entrées : on retire d'abord celles qui ont expiré, et tout seulement en dernier recours
  if (cache.size > 20000) { for (const [k, e] of cache) if (t - e.at > 60000) cache.delete(k); if (cache.size > 18000) cache.clear(); }
  cache.set(key, { at: t, v });
  return v;
}
const flush = () => cache.clear();
// Invalidation ciblée : on ne jette que les entrées d'une clique, pas le classement global de 500 000 joueurs
const drop = (prefix) => { for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k); };

// --- Compétition globale -------------------------------------------------
// Le rang se déduit d'un histogramme des totaux : pas besoin de trier 500 000 lignes à chaque requête.
function histogram(matchday = null) {
  return cached(`hist:${matchday}`, 15000, () => {
    const rows = matchday == null
      ? all('SELECT total AS v, COUNT(*) AS c FROM user_scores GROUP BY total ORDER BY total DESC')
      : all('SELECT pts AS v, COUNT(*) AS c FROM user_md_scores WHERE matchday = ? GROUP BY pts ORDER BY pts DESC', matchday);
    const rank = new Map();
    let before = 0;
    for (const r of rows) { rank.set(r.v, before + 1); before += r.c; }
    return { rank, n: before, values: rows.map((r) => r.v) };
  });
}
function rankOf(value, matchday = null) {
  const h = histogram(matchday);
  if (h.rank.has(value)) return h.rank.get(value);
  // valeur absente de l'histogramme (score tout juste modifié) : rang du premier total inférieur
  for (const v of h.values) if (v < value) return h.rank.get(v);
  return h.n + 1;
}
const playerCount = () => cached('players', 15000, () => get('SELECT COUNT(*) AS c FROM users').c);

const ROW = `s.user_id AS userId, u.username AS name, u.emoji, s.pts, s.season_pts AS seasonPts, s.total, s.played, s.upset, s.exact, s.diff, s.result, s.miss,
             s.bonus_hits AS bonusHits, s.malus_hits AS malusDealt`;
const blank = (u) => ({ userId: u.id, name: u.username, emoji: u.emoji, pts: 0, seasonPts: 0, total: 0, played: 0, upset: 0, exact: 0, diff: 0, result: 0, miss: 0, bonusHits: 0, malusDealt: 0 });

function scoreRow(userId) {
  const r = get(`SELECT ${ROW} FROM user_scores s JOIN users u ON u.id = s.user_id WHERE s.user_id = ?`, userId);
  if (r) return r;
  const u = get('SELECT id, username, emoji FROM users WHERE id = ?', userId);
  return u ? blank(u) : null;
}

function globalBoard(userId, { matchday = null, page = 0 } = {}) {
  const size = 50;
  page = Math.max(0, Math.min(19, Number(page) || 0)); // le top 1000 est consultable
  const top = cached(`top:${matchday}:${page}`, 15000, () => {
    const rows = matchday == null
      ? all(`SELECT ${ROW} FROM user_scores s JOIN users u ON u.id = s.user_id ORDER BY s.total DESC, s.user_id LIMIT ? OFFSET ?`, size, page * size)
      : all(`SELECT d.user_id AS userId, u.username AS name, u.emoji, d.pts AS total FROM user_md_scores d JOIN users u ON u.id = d.user_id
             WHERE d.matchday = ? ORDER BY d.pts DESC, d.user_id LIMIT ? OFFSET ?`, matchday, size, page * size);
    rows.forEach((r) => { r.rank = rankOf(r.total, matchday); });
    return rows;
  });
  let me = null, around = [];
  if (matchday == null) {
    me = scoreRow(userId);
    if (me) {
      me.rank = rankOf(me.total);
      const up = all(`SELECT ${ROW} FROM user_scores s JOIN users u ON u.id = s.user_id WHERE s.total > ? ORDER BY s.total ASC, s.user_id DESC LIMIT 2`, me.total).reverse();
      const down = all(`SELECT ${ROW} FROM user_scores s JOIN users u ON u.id = s.user_id WHERE s.total < ? ORDER BY s.total DESC, s.user_id LIMIT 2`, me.total);
      around = [...up, me, ...down].map((r) => ({ ...r, rank: rankOf(r.total) }));
    }
  } else {
    const d = get('SELECT pts FROM user_md_scores WHERE user_id = ? AND matchday = ?', userId, matchday);
    const u = get('SELECT id, username, emoji FROM users WHERE id = ?', userId);
    if (d && u) me = { userId: u.id, name: u.username, emoji: u.emoji, total: d.pts, rank: rankOf(d.pts, matchday) };
  }
  return { scope: 'global', matchday, page, pageSize: size, rows: top, me, around, players: matchday == null ? playerCount() : histogram(matchday).n };
}

// --- Clique privée ---------------------------------------------------------
const membersOf = (leagueId) => all(
  `SELECT u.id, u.username, u.emoji, u.fav_team AS favTeam, u.fav_at AS favAt, lm.joined_at AS joinedAt, lm.invited_by AS invitedBy, lm.wish, lm.paid
   FROM league_members lm JOIN users u ON u.id = lm.user_id WHERE lm.league_id = ? ORDER BY lm.joined_at, u.id`, leagueId);

function rankRows(rows) {
  rows.sort((a, b) => (b.total - a.total) || ((b.exact + b.upset) - (a.exact + a.upset)) || ((b.diff + b.result) - (a.diff + a.result)) || a.name.localeCompare(b.name, 'fr'));
  rows.forEach((r, i) => {
    const p = rows[i - 1];
    r.rank = p && p.total === r.total && p.exact + p.upset === r.exact + r.upset && p.diff + p.result === r.diff + r.result ? p.rank : i + 1;
  });
  return rows;
}

// Classement d'une ligue : points personnels + malus reçus des autres membres + points en direct
function leagueBoard(leagueId, { matchday = null } = {}) {
  return cached(`lb:${leagueId}:${matchday}`, 8000, () => {
    const cfg = getConfig();
    const members = membersOf(leagueId);
    const ids = members.map((m) => m.id);
    const rows = new Map(members.map((m) => [m.id, { ...blank(m), joinedAt: m.joinedAt, favTeam: m.favTeam || null, adj: 0, live: 0, malusTaken: 0, malusDealt: 0, derbyWon: 0, derbyLost: 0, byMatchday: {} }]));
    for (const s of allIn(`SELECT ${ROW} FROM user_scores s JOIN users u ON u.id = s.user_id WHERE s.user_id IN (??)`, ids)) {
      Object.assign(rows.get(s.userId), { ...s, malusDealt: 0 });
    }
    for (const d of allIn('SELECT user_id, matchday, pts FROM user_md_scores WHERE user_id IN (??)', ids)) rows.get(d.user_id).byMatchday[d.matchday] = d.pts;
    // Malus : le score exact d'un membre retire des points aux autres membres présents dans la clique au coup d'envoi
    const hit = (hitterId, kickoff, md, live) => {
      const h = rows.get(hitterId);
      if (!h || h.joinedAt > kickoff) return;
      if (!live) h.malusDealt++;
      for (const v of rows.values()) {
        if (v.userId === hitterId || v.joinedAt > kickoff) continue;
        if (live) { if (matchday == null || md === matchday) v.live -= cfg.malusPenalty; continue; }
        v.malusTaken++;
        v.adj -= cfg.malusPenalty;
        if (md != null) v.byMatchday[md] = (v.byMatchday[md] || 0) - cfg.malusPenalty;
      }
    };
    for (const p of allIn(`SELECT p.user_id, m.kickoff, m.matchday FROM predictions p JOIN matches m ON m.id = p.match_id WHERE p.user_id IN (??) AND p.hit = 1`, ids)) hit(p.user_id, p.kickoff, p.matchday, false);
    // Matchs en cours : points provisoires
    const liveMs = cached('live', 5000, () => all(`SELECT * FROM matches WHERE status = 'live' AND home_score IS NOT NULL AND away_score IS NOT NULL`));
    for (const m of liveMs) {
      if (matchday != null && m.matchday !== matchday) continue;
      for (const p of allIn(`SELECT * FROM predictions WHERE user_id IN (??) AND match_id = ?`, ids, m.id)) {
        const r = predictionPoints(p, m, cfg);
        rows.get(p.user_id).live += r.pts;
        if (r.malusHit) hit(p.user_id, m.kickoff, m.matchday, true);
      }
    }
    // Derby de clochers : quand les clubs de cœur de deux membres s'affrontent, le meilleur prono prend des points à l'autre camp
    const derbies = [];
    const fans = members.filter((u) => u.favTeam);
    const clubs = [...new Set(fans.map((u) => u.favTeam))];
    if (cfg.derbyStake && clubs.length >= 2) {
      const ms = allIn(`SELECT * FROM matches WHERE home_id IN (??) AND away_id IN (??) AND status IN ('finished', 'live') AND home_score IS NOT NULL AND away_score IS NOT NULL`, clubs, clubs);
      for (const m of ms) {
        const isLive = m.status === 'live';
        if (isLive && matchday != null && m.matchday !== matchday) continue;
        const camp = (teamId) => fans.filter((u) => u.favTeam === teamId && u.favAt <= m.kickoff && u.joinedAt <= m.kickoff);
        const A = camp(m.home_id), B = camp(m.away_id);
        if (!A.length || !B.length) continue;
        const got = new Map(allIn('SELECT user_id, home, away, bonus, malus, fan, ht, ht_home, ht_away FROM predictions WHERE match_id = ? AND user_id IN (??)', m.id, [...A, ...B].map((u) => u.id)).map((p) => [p.user_id, predictionPoints(p, m, cfg).pts]));
        const avg = (c) => c.reduce((s, u) => s + (got.get(u.id) || 0), 0) / c.length;
        const a = avg(A), b = avg(B);
        if (a === b) continue;
        const [win, lose] = a > b ? [A, B] : [B, A];
        const give = (list, d) => list.forEach((u) => {
          const r = rows.get(u.id);
          if (isLive) { r.live += d; return; }
          r.adj += d; r.byMatchday[m.matchday] = (r.byMatchday[m.matchday] || 0) + d;
          if (d > 0) r.derbyWon++; else r.derbyLost++;
        });
        give(win, cfg.derbyStake); give(lose, -cfg.derbyStake);
        derbies.push({ matchId: m.id, matchday: m.matchday, homeId: m.home_id, awayId: m.away_id, live: isLive, winners: win.map((u) => u.id), losers: lose.map((u) => u.id), stake: cfg.derbyStake });
      }
    }
    const out = [...rows.values()].map((r) => ({ ...r, matchPts: r.pts, total: (matchday == null ? r.total + r.adj : (r.byMatchday[matchday] || 0)) + r.live }));
    rankRows(out);
    if (matchday == null) {
      // Évolution depuis la journée précédente
      const last = cached('lastMd', 15000, () => get(`SELECT MAX(matchday) AS n FROM matches WHERE status = 'finished'`).n);
      if (last) {
        const prev = rankRows(out.map((r) => ({ ...r, total: r.total - r.live - (r.byMatchday[last] || 0) })));
        const pr = new Map(prev.map((r) => [r.userId, r.rank]));
        if (prev.some((r) => r.total !== 0)) out.forEach((r) => { r.move = pr.get(r.userId) - r.rank; });
      }
    }
    return { rows: out, derbies: derbies.filter((d) => matchday == null || d.matchday === matchday), liveNow: liveMs.some((m) => matchday == null || m.matchday === matchday), titles: matchday == null ? titles(out) : [], coach: coachLine(matchday) };
  });
}

// Titres de ligue : de quoi alimenter le chambrage
function titles(rows) {
  const best = (fn, min = 1) => { let top = null; for (const r of rows) { const v = fn(r); if (v >= min && (!top || v > top.v)) top = { r, v }; } return top; };
  const defs = [
    ['sniper', '🎯', 'Sniper', 'scores exacts', (r) => r.exact + r.upset, 1],
    ['kamikaze', '🔥', 'Kamikaze', 'scores exacts contre la cote', (r) => r.upset, 1],
    ['artificier', '💣', 'Artificier', 'malus qui ont fait mouche', (r) => r.malusDealt, 1],
    ['paratonnerre', '🧲', 'Paratonnerre', 'malus encaissés', (r) => r.malusTaken, 1],
    ['doubleur', '⚡', 'Roi du ×2', 'bonus transformés', (r) => r.bonusHits, 1],
    ['chatnoir', '🐈‍⬛', 'Chat noir', 'pronos ratés', (r) => r.miss, 3],
  ];
  return defs.map(([key, emoji, label, unit, fn, min]) => { const t = best(fn, min); return t ? { key, emoji, label, unit, userId: t.r.userId, name: t.r.name, value: t.v } : null; }).filter(Boolean);
}

// « Le Coach » : le score de l'algorithme, repère commun à toutes les cliques
function coachLine(matchday = null) {
  const id = require('./db').getSetting('bot_user_id');
  if (!id) return null;
  return cached(`coach:${matchday}`, 15000, () => {
    const u = get('SELECT id, username, emoji, created_at FROM users WHERE id = ?', id);
    if (!u) return null;
    const since = get('SELECT MIN(m.matchday) AS n FROM predictions p JOIN matches m ON m.id = p.match_id WHERE p.user_id = ?', id).n;
    const total = matchday == null
      ? (get('SELECT total FROM user_scores WHERE user_id = ?', id) || { total: 0 }).total
      : (get('SELECT pts FROM user_md_scores WHERE user_id = ? AND matchday = ?', id, matchday) || {}).pts;
    if (total == null) return null;
    return { userId: u.id, name: u.username, emoji: u.emoji, total, since };
  });
}

function leaderboard(user, { league = null, matchday = null, page = 0 } = {}) {
  const cfg = getConfig();
  const seasonClosed = !!(require('./db').getSetting('season_results') || {}).standings;
  if (!league) return { ...globalBoard(user.id, { matchday, page }), seasonClosed };
  const lg = get('SELECT l.* FROM leagues l JOIN league_members lm ON lm.league_id = l.id WHERE l.id = ? AND lm.user_id = ?', league, user.id);
  if (!lg) return null;
  const b = leagueBoard(lg.id, { matchday });
  return { scope: 'league', league: { id: lg.id, name: lg.name, prize: lg.prize, forfeit: lg.forfeit }, matchday, rows: b.rows, derbies: b.derbies, liveNow: b.liveNow, titles: b.titles, coach: b.coach, seasonClosed, penalty: cfg.malusPenalty };
}

// Bilan d'une journée pour un joueur : son gain, les scores de sa clique, le général, son rang global
function recap(user, matchday, leagueId = null) {
  const d = get('SELECT pts FROM user_md_scores WHERE user_id = ? AND matchday = ?', user.id, matchday);
  const me = scoreRow(user.id);
  const leagues = all('SELECT l.id, l.name FROM leagues l JOIN league_members lm ON lm.league_id = l.id WHERE lm.user_id = ? ORDER BY lm.joined_at', user.id);
  const lg = leagues.find((l) => l.id === Number(leagueId)) || leagues[0] || null;
  const ms = all('SELECT status, kickoff FROM matches WHERE matchday = ?', matchday);
  if (!ms.length) return null; // journée inconnue
  const out = {
    matchday,
    started: ms.some((m) => m.status !== 'cancelled' && isStarted(m)), // faux : journée à venir, pas encore de bilan

    complete: ms.length > 0 && ms.every((m) => m.status === 'finished' || m.status === 'postponed' || m.status === 'cancelled'),
    gain: d ? d.pts : 0, played: !!d,
    global: { rank: rankOf(me ? me.total : 0), total: me ? me.total : 0, players: playerCount(), dayRank: d ? rankOf(d.pts, matchday) : null, dayPlayers: histogram(matchday).n },
    leagues, league: null,
  };
  if (lg) {
    const pick = (r) => ({ userId: r.userId, name: r.name, emoji: r.emoji, total: r.total, rank: r.rank, move: r.move, exact: r.exact + r.upset });
    const day = leagueBoard(lg.id, { matchday }).rows;
    const gen = leagueBoard(lg.id).rows;
    const mine = day.find((r) => r.userId === user.id);
    if (mine) out.gain = mine.total; // dans la clique, le gain tient compte des malus reçus
    out.league = { id: lg.id, name: lg.name, day: day.map(pick), general: gen.map(pick) };
    out.coach = coachLine(matchday);
    out.duel = require('./duels').mine(lg, user.id, matchday);
    out.derbies = leagueBoard(lg.id, { matchday }).derbies;
  }
  return out;
}

module.exports = { coachLine, isStarted, hasScore, cached, flush, drop, rankOf, playerCount, scoreRow, globalBoard, membersOf, leagueBoard, leaderboard, recap, rankRows };
