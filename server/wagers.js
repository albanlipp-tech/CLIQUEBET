'use strict';
// Paris de potes : « je te parie une bière sur ce match ». Un défi entre deux membres d'une clique,
// sur un match ou sur toute une journée. L'enjeu est un texte libre (bière, kebab, repas, corvée…) :
// aucun argent ne passe par l'app. L'ardoise garde la trace de qui doit quoi à qui.
const { db, get, all, run, tx, getConfig } = require('./db');
const { now, nowIso } = require('./time');
const { predictionPoints } = require('./scoring');
const board = require('./board');
const leagues = require('./leagues');
const notify = require('./notify');
const { fail } = leagues;

db.exec(`
CREATE TABLE IF NOT EXISTS wagers (
  id INTEGER PRIMARY KEY,
  league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,              -- match | day
  match_id INTEGER REFERENCES matches(id) ON DELETE CASCADE,
  matchday INTEGER NOT NULL,
  emoji TEXT NOT NULL,
  stake TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | accepted | declined | cancelled | expired | won | draw | void
  winner_id INTEGER,
  score_from INTEGER, score_to INTEGER,
  settled INTEGER NOT NULL DEFAULT 0,
  deadline TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_wagers_league ON wagers(league_id, id);
CREATE INDEX IF NOT EXISTS idx_wagers_open ON wagers(status, deadline);
  CREATE INDEX IF NOT EXISTS idx_wagers_day ON wagers(league_id, matchday);
CREATE INDEX IF NOT EXISTS idx_wagers_inbox ON wagers(to_id, deadline) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_wagers_accepted ON wagers(scope, matchday, match_id) WHERE status = 'accepted';
CREATE INDEX IF NOT EXISTS idx_wagers_from ON wagers(from_id);
CREATE INDEX IF NOT EXISTS idx_wagers_to ON wagers(to_id);
CREATE INDEX IF NOT EXISTS idx_wagers_match ON wagers(match_id);
CREATE INDEX IF NOT EXISTS idx_wagers_debts ON wagers(league_id, id) WHERE status = 'won' AND settled = 0;
`);
// Un seul pari en cours par paire de joueurs et par objet : garanti par la base, même avec plusieurs processus web
try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_wagers_pair ON wagers(league_id, scope, matchday, COALESCE(match_id, 0), MIN(from_id, to_id), MAX(from_id, to_id)) WHERE status IN ('pending','accepted')`); } catch { /* base ancienne avec doublons : le contrôle applicatif reste en place */ }

const STAKES = [
  { emoji: '🍺', label: 'Une bière' }, { emoji: '☕', label: 'Un café' }, { emoji: '🥐', label: 'Les croissants' }, { emoji: '🥙', label: 'Un kebab' },
  { emoji: '🍕', label: 'Une pizza' }, { emoji: '🍽️', label: 'Un repas' }, { emoji: '🍻', label: 'Sa tournée' }, { emoji: '🧽', label: 'Une corvée' },
];
const MAX_OPEN = 5; // défis en attente ou en cours lancés par un joueur, par journée et par clique

const names = (ids) => new Map(all(`SELECT id, username, emoji FROM users WHERE id IN (${ids.map(() => '?').join(',') || 'NULL'})`, ...ids).map((u) => [u.id, u]));
const matchLabel = (id) => { const m = get('SELECT h.name AS hn, a.name AS an FROM matches m JOIN teams h ON h.id = m.home_id JOIN teams a ON a.id = m.away_id WHERE m.id = ?', id); return m ? `${m.hn} – ${m.an}` : 'ce match'; };
const what = (w) => (w.scope === 'match' ? matchLabel(w.match_id) : `la journée ${w.matchday}`);
const stakeTxt = (w) => `${w.emoji} ${w.stake}`;
const url = (w) => `/#/clique/${w.league_id}`;

function create(user, leagueId, body) {
  const lg = leagues.mustBeMember(leagueId, user.id);
  const toId = Number(body.toId);
  if (toId === user.id) fail(400, 'Tu ne peux pas te défier toi-même.');
  if (!leagues.memberOf(lg.id, toId)) fail(404, 'Joueur introuvable dans cette clique.');
  const stake = String(body.stake || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (stake.length < 2) fail(400, 'Précise ce que vous pariez.');
  const preset = STAKES.find((s) => s.label === stake);
  const emoji = preset ? preset.emoji : '🤝';
  let matchId = null, matchday, deadline;
  const t = nowIso();
  if (body.scope === 'day') {
    matchday = Number(body.matchday);
    const d = get(`SELECT MIN(kickoff) AS first, SUM(status IN ('live','finished')) AS started FROM matches WHERE matchday = ? AND status NOT IN ('postponed','cancelled')`, matchday);
    if (!d || !d.first) fail(404, 'Journée introuvable.');
    if (d.first <= t || d.started) fail(409, 'Trop tard : la journée a commencé.');
    deadline = d.first;
  } else {
    const m = get('SELECT id, matchday, kickoff, status FROM matches WHERE id = ?', Number(body.matchId));
    if (!m) fail(404, 'Match introuvable.');
    if (m.status !== 'scheduled' || board.isStarted(m)) fail(409, 'Trop tard : le match a commencé.');
    matchId = m.id; matchday = m.matchday; deadline = m.kickoff;
  }
  const scope = matchId ? 'match' : 'day';
  const open = get(`SELECT COUNT(*) AS c FROM wagers WHERE league_id = ? AND from_id = ? AND matchday = ? AND status IN ('pending','accepted')`, lg.id, user.id, matchday).c;
  if (open >= MAX_OPEN) fail(400, `Doucement : ${MAX_OPEN} paris de potes maximum par journée.`);
  // Lancer puis retirer en boucle ne sert pas à harceler un pote : tout compte, même les paris retirés
  const launched = get('SELECT COUNT(*) AS c FROM wagers WHERE league_id = ? AND from_id = ? AND matchday = ?', lg.id, user.id, matchday).c;
  if (launched >= MAX_OPEN * 3) fail(429, 'Tu as assez lancé de paris sur cette journée.');
  const dup = get(`SELECT 1 AS x FROM wagers WHERE league_id = ? AND scope = ? AND matchday = ? AND COALESCE(match_id, 0) = ? AND status IN ('pending','accepted')
                   AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))`, lg.id, scope, matchday, matchId || 0, user.id, toId, toId, user.id);
  if (dup) fail(409, 'Vous avez déjà un pari en cours là-dessus.');
  let id;
  try {
    id = Number(run('INSERT INTO wagers(league_id, from_id, to_id, scope, match_id, matchday, emoji, stake, deadline, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      lg.id, user.id, toId, scope, matchId, matchday, emoji, stake, deadline, t).lastInsertRowid);
  } catch (e) { if (/UNIQUE/i.test(e.message)) fail(409, 'Vous avez déjà un pari en cours là-dessus.'); throw e; }
  const w = get('SELECT * FROM wagers WHERE id = ?', id);
  notify.notify(toId, { title: `${emoji} ${user.username} te lance un pari`, body: `« ${stake} » sur ${what(w)}. Celui qui marque le moins de points régale. Tu relèves ?`, url: url(w), tag: `wager-${id}` }, 'league');
  return { ok: true, id };
}

// Le match (ou la journée) du pari a-t-il commencé, d'après l'horaire et l'état actuels ?
function kicked(w) {
  if (w.scope === 'match') { const m = get('SELECT kickoff, status FROM matches WHERE id = ?', w.match_id); return !m || m.status !== 'scheduled' || board.isStarted(m); }
  const d = get(`SELECT MIN(kickoff) AS first, SUM(status IN ('live','finished')) AS started FROM matches WHERE matchday = ? AND status NOT IN ('postponed','cancelled')`, w.matchday);
  return !d || !d.first || d.first <= nowIso() || d.started > 0;
}

function act(user, leagueId, wagerId, action) {
  const lg = leagues.mustBeMember(leagueId, user.id);
  const w = get('SELECT * FROM wagers WHERE id = ? AND league_id = ?', wagerId, lg.id);
  if (!w) fail(404, 'Pari introuvable.');
  const t = nowIso();
  if (action === 'accept' || action === 'decline') {
    if (w.to_id !== user.id) fail(403, 'Ce pari ne t\'est pas adressé.');
    if (w.status !== 'pending') fail(409, 'Ce pari n\'attend plus de réponse.');
    // On relit le coup d'envoi réel : un match avancé ou déjà parti ne se parie plus, quelle que soit l'échéance notée à la création
    if (w.deadline <= t || kicked(w)) { run(`UPDATE wagers SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'pending'`, t, w.id); fail(409, 'Trop tard : le coup d\'envoi est passé.'); }
    if (!run('UPDATE wagers SET status = ? WHERE id = ? AND status = \'pending\'', action === 'accept' ? 'accepted' : 'declined', w.id).changes) fail(409, 'Ce pari n\'attend plus de réponse.');
    notify.notify(w.from_id, action === 'accept'
      ? { title: `${w.emoji} Pari tenu !`, body: `${user.username} relève ton pari « ${w.stake} » sur ${what(w)}.`, url: url(w), tag: `wager-${w.id}` }
      : { title: '🙅 Pari refusé', body: `${user.username} se dégonfle : pas de « ${w.stake} » sur ${what(w)}.`, url: url(w), tag: `wager-${w.id}` }, 'league');
  } else if (action === 'cancel') {
    if (w.from_id !== user.id) fail(403, 'Seul celui qui a lancé le pari peut le retirer.');
    if (w.status !== 'pending') fail(409, 'Trop tard : le pari a déjà une réponse.');
    if (!run(`UPDATE wagers SET status = 'cancelled', resolved_at = ? WHERE id = ? AND status = 'pending'`, t, w.id).changes) fail(409, 'Trop tard : le pari a déjà une réponse.');
  } else if (action === 'settle') {
    if (w.status !== 'won') fail(409, 'Ce pari n\'a pas de dette à régler.');
    if (w.winner_id !== user.id) fail(403, 'C\'est au gagnant de confirmer que la dette est réglée.');
    run(`UPDATE wagers SET settled = 1 WHERE id = ? AND status = 'won'`, w.id);
  } else fail(400, 'Action inconnue.');
  return { ok: true };
}

// Résultat des paris dont le match (ou la journée) est terminé, expiration de ceux restés sans réponse
function resolveDue(limit = 2000) {
  const t = nowIso();
  const cfg = getConfig();
  run(`UPDATE wagers SET status = 'expired', resolved_at = ? WHERE status = 'pending' AND deadline <= ?`, t, t);
  // Un match « terminé » sans score (saisie en cours) attend ; une journée n'est tranchée qu'une fois tous ses matchs notés
  const due = all(`SELECT w.*, m.status AS ms FROM wagers w JOIN matches m ON m.id = w.match_id
                   WHERE w.status = 'accepted' AND w.scope = 'match' AND (m.status IN ('postponed','cancelled') OR (m.status = 'finished' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL)) LIMIT ?`, limit);
  const days = all(`SELECT matchday AS n FROM matches WHERE matchday IS NOT NULL GROUP BY matchday
                    HAVING SUM(status IN ('finished','postponed','cancelled')) = COUNT(*) AND SUM(status = 'finished') > 0
                       AND SUM(status = 'finished' AND (COALESCE(scored_sig, '') = '' OR home_score IS NULL)) = 0`).map((d) => d.n);
  if (days.length) due.push(...all(`SELECT w.*, 'finished' AS ms FROM wagers w WHERE w.status = 'accepted' AND w.scope = 'day' AND w.matchday IN (${days.map(() => '?').join(',')}) LIMIT ?`, ...days, limit));
  let done = 0;
  const fresh = new Set();
  for (const w of due) {
   try {
    let a = 0, b = 0, status = 'void', forfeit = null;
    if (w.scope === 'match' && w.ms === 'finished') {
      const m = get('SELECT * FROM matches WHERE id = ?', w.match_id);
      const of = (uid) => { const p = get('SELECT home, away, bonus, malus, fan, ht, ht_home, ht_away FROM predictions WHERE user_id = ? AND match_id = ?', uid, w.match_id); return p ? predictionPoints(p, m, cfg).pts : 0; };
      a = of(w.from_id); b = of(w.to_id); status = a === b ? 'draw' : 'won';
    } else if (w.scope === 'day') {
      // Classement relu à neuf (jamais une version en cache d'avant la notation)
      if (!fresh.has(w.league_id)) { board.drop(`lb:${w.league_id}:`); fresh.add(w.league_id); }
      const rows = new Map(board.leagueBoard(w.league_id, { matchday: w.matchday }).rows.map((r) => [r.userId, r.total]));
      const inA = rows.has(w.from_id), inB = rows.has(w.to_id);
      if (inA && inB) { a = rows.get(w.from_id); b = rows.get(w.to_id); status = a === b ? 'draw' : 'won'; }
      // Quitter la clique pour esquiver l'ardoise ne marche pas : celui qui part perd par forfait
      else if (inA !== inB) { a = inA ? rows.get(w.from_id) : 0; b = inB ? rows.get(w.to_id) : 0; status = 'won'; forfeit = inA ? w.from_id : w.to_id; }
    }
    const winner = status === 'won' ? (forfeit || (a > b ? w.from_id : w.to_id)) : null;
    const ok = run(`UPDATE wagers SET status = ?, winner_id = ?, score_from = ?, score_to = ?, resolved_at = ? WHERE id = ? AND status = 'accepted'`, status, winner, a, b, t, w.id).changes;
    if (!ok) continue;
    done++;
    if (status === 'void') continue;
    const u = names([w.from_id, w.to_id]);
    for (const [me, other, mine, theirs] of [[w.from_id, w.to_id, a, b], [w.to_id, w.from_id, b, a]]) {
      const o = u.get(other); if (!o) continue;
      notify.notify(me, status === 'draw'
        ? { title: `${w.emoji} Pari nul`, body: `${mine}-${theirs} contre ${o.username} sur ${what(w)} : chacun garde sa mise.`, url: url(w), tag: `wager-${w.id}` }
        : winner === me
          ? { title: `${w.emoji} Pari gagné !`, body: `${mine}-${theirs} sur ${what(w)} : ${o.username} te doit « ${w.stake} ». C'est noté sur l'ardoise.`, url: url(w), tag: `wager-${w.id}` }
          : { title: `${w.emoji} Pari perdu`, body: `${mine}-${theirs} sur ${what(w)} : tu dois « ${w.stake} » à ${o.username}. C'est noté sur l'ardoise.`, url: url(w), tag: `wager-${w.id}` }, 'league');
    }
   } catch (e) { console.error('[paris] pari', w.id, 'non tranché :', e.message); }
  }
  return done;
}
// Tout écouler sans bloquer le serveur : par paquets, en rendant la main entre deux
async function resolveAll() {
  let total = 0;
  for (let i = 0; i < 40; i++) { const n = resolveDue(500); total += n; if (n < 400) break; await new Promise((r) => setImmediate(r)); }
  return total;
}

const shape = (w, u, ml) => ({
  id: w.id, scope: w.scope, matchId: w.match_id, matchday: w.matchday, label: w.scope === 'match' ? ml(w.match_id) : `Journée ${w.matchday}`,
  emoji: w.emoji, stake: w.stake, status: w.status, deadline: w.deadline, createdAt: w.created_at,
  from: { id: w.from_id, name: (u.get(w.from_id) || {}).username, emoji: (u.get(w.from_id) || {}).emoji, score: w.score_from },
  to: { id: w.to_id, name: (u.get(w.to_id) || {}).username, emoji: (u.get(w.to_id) || {}).emoji, score: w.score_to },
  winnerId: w.winner_id, settled: !!w.settled,
});

// Les paris de la clique : ceux qui m'attendent, ceux en cours, l'ardoise (dettes non réglées), l'historique récent
function view(user, leagueId) {
  const lg = leagues.mustBeMember(leagueId, user.id);
  // Les dettes ne sortent jamais de l'ardoise, quel que soit le nombre de paris lancés depuis
  const owed = all(`SELECT * FROM wagers WHERE league_id = ? AND status = 'won' AND settled = 0 ORDER BY id DESC LIMIT 100`, lg.id);
  const seen = new Set(owed.map((w) => w.id));
  const rows = [...owed, ...all(`SELECT * FROM wagers WHERE league_id = ? AND status IN ('pending','accepted','won','draw') ORDER BY id DESC LIMIT 200`, lg.id).filter((w) => !seen.has(w.id))].sort((x, y) => y.id - x.id);
  const u = names([...new Set(rows.flatMap((w) => [w.from_id, w.to_id]))]);
  const cache = new Map();
  const ml = (id) => { if (!cache.has(id)) cache.set(id, matchLabel(id)); return cache.get(id); };
  const list = rows.map((w) => shape(w, u, ml));
  const debts = list.filter((w) => w.status === 'won' && !w.settled);
  // Bilan de l'ardoise par joueur : ce qu'on lui doit, ce qu'il doit
  const tab = new Map();
  for (const w of debts) {
    const loser = w.winnerId === w.from.id ? w.to : w.from, winner = w.winnerId === w.from.id ? w.from : w.to;
    for (const [p, k] of [[winner, 'owed'], [loser, 'owes']]) { const r = tab.get(p.id) || { userId: p.id, name: p.name, emoji: p.emoji, owed: 0, owes: 0 }; r[k]++; tab.set(p.id, r); }
  }
  return {
    stakes: STAKES, maxOpen: MAX_OPEN,
    inbox: list.filter((w) => w.status === 'pending' && w.to.id === user.id),
    sent: list.filter((w) => w.status === 'pending' && w.from.id === user.id),
    running: list.filter((w) => w.status === 'accepted'),
    debts, table: [...tab.values()].sort((a, b) => (b.owes - a.owes) || (b.owed - a.owed)),
    history: list.filter((w) => ['won', 'draw'].includes(w.status)).slice(0, 20),
  };
}

// Mes paris sur une journée dans une clique : l'état s'affiche sur la carte du match
function mine(userId, leagueId, matchday) {
  const rows = all(`SELECT * FROM wagers WHERE league_id = ? AND matchday = ? AND (from_id = ? OR to_id = ?) AND status IN ('pending','accepted','won','draw') ORDER BY id DESC LIMIT 40`, leagueId, matchday, userId, userId);
  if (!rows.length) return [];
  const u = names([...new Set(rows.flatMap((w) => [w.from_id, w.to_id]))]);
  return rows.map((w) => shape(w, u, () => ''));
}

// Les défis qui attendent ma réponse, toutes cliques confondues (bandeau de l'écran Pronos)
function inbox(userId) {
  const rows = all(`SELECT * FROM wagers WHERE to_id = ? AND status = 'pending' AND deadline > ? ORDER BY deadline LIMIT 10`, userId, nowIso());
  if (!rows.length) return [];
  const u = names([...new Set(rows.map((w) => w.from_id))]);
  return rows.map((w) => ({ ...shape(w, u, matchLabel), leagueId: w.league_id }));
}

// Pour la Gazette : les paris de potes réglés sur une journée
function linesFor(leagueId, matchday) {
  const rows = all(`SELECT * FROM wagers WHERE league_id = ? AND matchday = ? AND status = 'won'`, leagueId, matchday);
  const u = names([...new Set(rows.flatMap((w) => [w.from_id, w.to_id]))]);
  return rows.map((w) => { const win = u.get(w.winner_id), lose = u.get(w.winner_id === w.from_id ? w.to_id : w.from_id); return win && lose ? `${lose.username} doit « ${w.stake} » à ${win.username} (pari perdu sur ${what(w)})` : null; }).filter(Boolean);
}

module.exports = { STAKES, MAX_OPEN, create, act, resolveDue, resolveAll, view, inbox, mine, linesFor };
