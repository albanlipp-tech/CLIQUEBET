'use strict';
// Le Championnat de la clique : à chaque journée de Ligue 1, chaque membre affronte un autre membre en duel.
// Victoire 3 points, nul 1. Calendrier tournant ; en nombre impair, le joueur sans adversaire affronte le Coach.
const { db, get, all, run, tx, getSetting } = require('./db');
const { now } = require('./time');
const board = require('./board');

// Les duels d'une journée terminée sont gravés : un départ ou une arrivée ne réécrit pas l'histoire
db.exec(`
CREATE TABLE IF NOT EXISTS duel_results (
  league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  matchday INTEGER NOT NULL,
  a INTEGER NOT NULL, b INTEGER NOT NULL,
  sa INTEGER NOT NULL, sb INTEGER NOT NULL,
  PRIMARY KEY (league_id, matchday, a)
) WITHOUT ROWID;
`);
const frozen = (leagueId, n) => all('SELECT a, b, sa, sb FROM duel_results WHERE league_id = ? AND matchday = ? ORDER BY a, b', leagueId, n);
function freeze(leagueId, n, ps, sc) {
  try { tx(() => { for (const [a, b] of ps) run('INSERT OR IGNORE INTO duel_results(league_id, matchday, a, b, sa, sb) VALUES(?,?,?,?,?,?)', leagueId, n, a, b, sc.get(a) || 0, sc.get(b) || 0); }); } catch (e) { console.warn('[duels] journée non gravée', e.message); }
}
const GONE = { name: 'Ancien membre', emoji: '👻' };

const days = () => board.cached('duelDays', 10000, () => all(
  `SELECT matchday AS n, MIN(kickoff) AS first,
          SUM(status IN ('finished','postponed','cancelled')) = COUNT(*) AND SUM(status = 'finished') > 0 AS done,
          SUM(status = 'finished' AND COALESCE(scored_sig, '') = '') = 0 AS scored
   FROM matches WHERE matchday IS NOT NULL GROUP BY matchday ORDER BY matchday`));

const COACH = 0; // identifiant du Coach dans un duel
function pairs(league, day) {
  if (league.created_at > day.first) return []; // la clique n'existait pas encore
  const ids = board.membersOf(league.id).filter((u) => u.joinedAt <= day.first).map((u) => u.id);
  if (ids.length < 2) return [];
  if (ids.length % 2) ids.push(COACH);
  const n = ids.length, r = (day.n - 1) % (n - 1);
  const rest = ids.slice(1);
  const ring = [ids[0], ...rest.slice(r), ...rest.slice(0, r)];
  return Array.from({ length: n / 2 }, (_, i) => [ring[i], ring[n - 1 - i]]);
}

function scoresOf(league, n) {
  const rows = board.leagueBoard(league.id, { matchday: n }).rows;
  const map = new Map(rows.map((r) => [r.userId, r.total]));
  const bot = getSetting('bot_user_id');
  map.set(COACH, bot ? ((get('SELECT pts FROM user_md_scores WHERE user_id = ? AND matchday = ?', bot, n) || {}).pts || 0) : 0);
  return map;
}

function compute(league) {
  return board.cached(`duels:${league.id}`, 8000, () => {
    const t = new Date(now()).toISOString();
    const who = new Map(board.membersOf(league.id).map((u) => [u.id, { userId: u.id, name: u.username, emoji: u.emoji }]));
    who.set(COACH, { userId: COACH, name: 'Le Coach', emoji: '🤖' });
    const table = new Map([...who.values()].filter((u) => u.userId !== COACH).map((u) => [u.userId, { ...u, p: 0, w: 0, d: 0, l: 0, pts: 0, pf: 0, pa: 0, streak: 0 }]));
    const rounds = [];
    let next = false;
    for (const day of days()) {
      const started = day.first <= t;
      if (!started && next) break; // on s'arrête à la prochaine journée
      // Journée terminée et déjà gravée : on relit, on ne recalcule pas
      const kept = started && day.done ? frozen(league.id, day.n) : [];
      const ps = kept.length ? kept.map((k) => [k.a, k.b]) : pairs(league, day);
      if (!started) next = true;
      if (!ps.length) continue;
      const sc = kept.length ? new Map(kept.flatMap((k) => [[k.a, k.sa], [k.b, k.sb]])) : started ? scoresOf(league, day.n) : null;
      if (!kept.length && started && day.done && day.scored) freeze(league.id, day.n, ps, sc);
      const state = !started ? 'next' : day.done ? 'done' : 'live';
      rounds.push({ n: day.n, first: day.first, state, pairs: ps.map(([a, b]) => ({ a: { userId: a, ...GONE, ...who.get(a), score: sc ? sc.get(a) || 0 : null }, b: { userId: b, ...GONE, ...who.get(b), score: sc ? sc.get(b) || 0 : null } })) });
      if (state !== 'done') continue;
      for (const [a, b] of ps) {
        const sa = sc.get(a) || 0, sb = sc.get(b) || 0;
        const rec = (id, f, ag) => {
          const r = table.get(id); if (!r) return;
          r.p++; r.pf += f; r.pa += ag;
          if (f > ag) { r.w++; r.pts += 3; r.streak = r.streak > 0 ? r.streak + 1 : 1; } else if (f === ag) { r.d++; r.pts += 1; r.streak = 0; } else { r.l++; r.streak = r.streak < 0 ? r.streak - 1 : -1; }
        };
        rec(a, sa, sb); rec(b, sb, sa);
      }
    }
    const rows = [...table.values()].sort((x, y) => (y.pts - x.pts) || ((y.pf - y.pa) - (x.pf - x.pa)) || (y.pf - x.pf) || x.name.localeCompare(y.name, 'fr'));
    rows.forEach((r, i) => { const p = rows[i - 1]; r.rank = p && p.pts === r.pts && p.pf - p.pa === r.pf - r.pa && p.pf === r.pf ? p.rank : i + 1; });
    return { table: rows, rounds };
  });
}

// Mon duel sur une journée (affiché en haut des pronos, dans le bilan et les notifications).
// Calculé pour cette seule journée : c'est sur le chemin le plus fréquenté de l'app.
function mine(league, userId, n) {
  const day = days().find((d) => d.n === n);
  if (!day) return null;
  const started = day.first <= new Date(now()).toISOString();
  const kept = started && day.done ? frozen(league.id, n) : [];
  const p = (kept.length ? kept.map((k) => [k.a, k.b]) : pairs(league, day)).find((x) => x[0] === userId || x[1] === userId);
  if (!p) return null;
  const oppId = p[0] === userId ? p[1] : p[0];
  const sc = kept.length ? new Map(kept.flatMap((k) => [[k.a, k.sa], [k.b, k.sb]])) : started ? scoresOf(league, n) : null;
  const o = oppId === COACH ? { username: 'Le Coach', emoji: '🤖' } : board.membersOf(league.id).find((u) => u.id === oppId) || { username: GONE.name, emoji: GONE.emoji };
  return { matchday: n, state: !started ? 'next' : day.done ? 'done' : 'live', me: sc ? sc.get(userId) || 0 : null,
    opp: { userId: oppId, name: o.username, emoji: o.emoji, score: sc ? sc.get(oppId) || 0 : null } };
}

function view(league, userId) {
  const c = compute(league);
  return { table: c.table, rounds: c.rounds.slice(-6).reverse(), total: c.rounds.length, me: userId };
}

module.exports = { pairs, compute, mine, view, COACH };
