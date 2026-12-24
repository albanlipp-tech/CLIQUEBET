'use strict';
// Le direct, côté canapé.
// 1. Synchro télé (anti-spoiler) : la télé a souvent du retard sur les données (box, streaming). Chaque joueur peut régler
//    son décalage, à la seconde : l'app lui montre alors le match tel qu'il était `décalage` secondes plus tôt
//    (score, temps de jeu, buts, cartons, fil du match, momentum), et retient d'autant ses notifications de but et de résultat.
//    Le réglage précis se fait en donnant la minute et la seconde affichées sur sa télé : le flux horodate le coup d'envoi
//    et la reprise, on en déduit le retard.
// 2. « Je regarde le match » : un pointage par match (télé, stade, bar), visible de sa clique.
// Le verrouillage des pronos, lui, reste à l'heure réelle pour tout le monde.
const { db, get, all, run } = require('./db');
const { now } = require('./time');

const MAX_DELAY = 900; // 15 minutes : au-delà, ce n'est plus du direct
const MIN = 60e3;

db.exec(`CREATE TABLE IF NOT EXISTS watching (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'tv',
  synced INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (user_id, match_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS watching_match ON watching(match_id, last_seen);`);

const MODES = { tv: ['📺', 'devant la télé'], stadium: ['🏟️', 'au stade'], bar: ['🍻', 'au bar'] };

// --- Décalage du joueur -------------------------------------------------
const delayOf = (userId) => { const u = get('SELECT tv_delay FROM users WHERE id = ?', userId); return (u && u.tv_delay) || 0; };
function setDelay(userId, seconds) {
  const s = Math.max(0, Math.min(MAX_DELAY, Math.round(Number(seconds) || 0)));
  run('UPDATE users SET tv_delay = ? WHERE id = ?', s, userId);
  return s;
}

// --- Le match tel qu'il était à un instant donné --------------------------
const cache = new Map(); // match -> { at, data }
function detailsOf(matchId) {
  const row = get('SELECT fetched_at, data FROM match_details WHERE match_id = ?', matchId);
  if (!row) return null;
  const c = cache.get(matchId);
  if (c && c.at === row.fetched_at) return c.data;
  let data = null;
  try { data = JSON.parse(row.data); } catch { data = null; }
  if (cache.size > 200) cache.clear();
  cache.set(matchId, { at: row.fetched_at, data });
  return data;
}
const minuteOf = (s) => { const x = /(\d+)(?:'?\+(\d+))?/.exec(String(s || '')); return x ? Number(x[1]) + (Number(x[2]) || 0) : null; };

// Repères horodatés du match : coup d'envoi, mi-temps, reprise, coup de sifflet final (millisecondes)
function periodsOf(m, d) {
  const p = (d && d.periods) || {};
  const k1 = p.k1 || Date.parse(m.kickoff);
  return { k1, ht: p.ht || null, k2: p.k2 || null, ft: p.ft || null, exact: !!p.k1 };
}

// Où en est le match à l'instant `at` : période, temps de jeu affiché, minutes jouées
function clockAt(p, at) {
  if (at < p.k1) return { phase: 'pre', clock: 'Coup d\'envoi', minute: 0 };
  if (!p.ht || at < p.ht) { const min = Math.floor((at - p.k1) / MIN) + 1; return { phase: 'h1', clock: min <= 45 ? `${min}'` : `45'+${min - 45}'`, minute: min }; }
  if (!p.k2 || at < p.k2) return { phase: 'ht', clock: 'MT', minute: Math.max(45, Math.ceil((p.ht - p.k1) / MIN)) };
  if (p.ft && at >= p.ft) return { phase: 'ft', clock: '', minute: 90 };
  const min = 46 + Math.floor((at - p.k2) / MIN);
  return { phase: 'h2', clock: min <= 90 ? `${min}'` : `90'+${min - 90}'`, minute: min };
}

// Renvoie null quand il n'y a rien à retenir (pas de décalage, match pas commencé, ou déjà fini aussi sur la télé du joueur)
function viewAt(m, d, delay, t = now()) {
  if (!delay || (m.status !== 'live' && m.status !== 'finished')) return null;
  const p = periodsOf(m, d), at = Number(t) - delay * 1000;
  // Match terminé : on masque encore pendant `delay` secondes après le coup de sifflet final
  const end = p.ft || (m.status === 'finished' ? Date.parse(m.updated_at || '') || null : null);
  if (m.status === 'finished' && (!end || at >= end)) return null;
  const c = clockAt({ ...p, ft: end }, at);
  if (c.phase === 'ft') return null;
  const seen = (e) => (e.ts != null ? e.ts <= at : (minuteOf(e.min) || 0) <= c.minute - 1 && c.phase !== 'pre');
  const events = ((d && d.events) || []).filter(seen);
  const feed = ((d && d.feed) || []).filter(seen);
  // Le score : celui annoncé par le dernier but visible, sinon le décompte des buts visibles
  let hs = 0, as = 0;
  const goals = events.filter((e) => ['goal', 'pen', 'og'].includes(e.kind));
  const last = [...goals].reverse().find((e) => Array.isArray(e.score));
  if (last) [hs, as] = last.score; else goals.forEach((e) => { if (e.side === 'h') hs++; else if (e.side === 'a') as++; });
  // Sans fiche détaillée, on ne peut pas dater les buts : par prudence, on montre le score connu `delay` secondes plus tôt
  if (!d || !d.events) {
    const ev = get('SELECT home_score, away_score FROM score_events WHERE match_id = ? AND created_at <= ? ORDER BY created_at DESC, rowid DESC LIMIT 1', m.id, new Date(at).toISOString());
    if (ev) { hs = ev.home_score; as = ev.away_score; }
  }
  if (m.home_score != null) { hs = Math.min(hs, m.home_score); as = Math.min(as, m.away_score); } // jamais d'avance sur le réel
  let momentum = (d && d.momentum) || null;
  if (momentum) { const n = Math.max(0, Math.ceil(Math.min(c.minute, c.phase === 'h1' ? 48 : 200) / momentum.step)); momentum = { step: momentum.step, values: momentum.values.slice(0, n) }; }
  const added = (d && d.added) || {};
  return {
    status: 'live', clock: c.clock, phase: c.phase === 'pre' ? 'h1' : c.phase, homeScore: hs, awayScore: as, events, feed, momentum,
    ht: c.phase === 'ht' || c.phase === 'h2' ? (d && d.ht) || null : null,
    added: { first: c.phase !== 'h1' || c.minute >= 45 ? added.first || null : null, second: c.phase === 'h2' && c.minute >= 90 ? added.second || null : null },
    delay,
  };
}

// Pour les vues de journée : la ligne du match, retardée pour ce joueur (ou la ligne d'origine s'il n'y a rien à retenir)
function maskRow(m, delay, t) {
  if (!delay || (m.status !== 'live' && m.status !== 'finished')) return m;
  const v = viewAt(m, detailsOf(m.id), delay, t);
  if (!v) return m;
  let goals = m.goals;
  try { const g = JSON.parse(m.goals || '[]'); goals = JSON.stringify(g.slice(0, v.homeScore + v.awayScore)); } catch { /* on garde tel quel */ }
  return { ...m, status: 'live', clock: v.clock, home_score: v.homeScore, away_score: v.awayScore, goals, highlights_url: null, stats: null, tv_masked: 1 };
}

// Réglage précis : le joueur donne le temps de jeu affiché sur sa télé (minute, seconde, période) à l'instant où il valide.
function syncFromClock(user, matchId, { min, sec, half }, t = now()) {
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  const m = get('SELECT * FROM matches WHERE id = ?', matchId);
  if (!m) throw Object.assign(new Error('Match introuvable.'), { status: 404 });
  if (m.status !== 'live') throw bad('La synchro se règle pendant un match en direct.');
  const mm = Number(min), ss = Number(sec || 0), hf = Number(half) === 2 ? 2 : 1;
  if (!Number.isInteger(mm) || mm < 0 || mm > 130 || !Number.isInteger(ss) || ss < 0 || ss > 59) throw bad('Indique la minute et la seconde affichées sur ta télé.');
  const p = periodsOf(m, detailsOf(m.id));
  if (hf === 2 && !p.k2) throw bad('La seconde période n\'a pas encore commencé dans les données du match. Réessaie dans une minute.');
  if (hf === 2 && mm < 45) throw bad('En seconde période, le chrono de la télé affiche au moins 45:00.');
  const base = hf === 2 ? p.k2 : p.k1;
  const played = (mm * 60 + ss - (hf === 2 ? 45 * 60 : 0)) * 1000;
  const raw = Math.round((Number(t) - (base + played)) / 1000); // retard de la télé sur le terrain, en secondes
  if (raw > MAX_DELAY) throw bad(`Ça ferait ${Math.round(raw / 60)} minutes de retard : vérifie la minute, la seconde et la période.`);
  if (raw < -20) throw bad('Ta télé serait en avance sur le match : vérifie la minute, la seconde et la période.');
  const delay = setDelay(user.id, Math.max(0, raw));
  run('UPDATE watching SET synced = 1, last_seen = ? WHERE user_id = ? AND match_id = ?', Number(t), user.id, m.id);
  return { delay, exact: p.exact, ahead: raw < 0 };
}

// --- Je regarde le match ---------------------------------------------------
const ACTIVE = 6 * MIN;
function watch(user, matchId, mode, t = now()) {
  const m = get('SELECT id, status, kickoff FROM matches WHERE id = ?', matchId);
  if (!m) throw Object.assign(new Error('Match introuvable.'), { status: 404 });
  if (m.status !== 'live' && !(m.status === 'scheduled' && Date.parse(m.kickoff) - Number(t) < 30 * MIN)) throw Object.assign(new Error('On pointe devant un match en direct, ou dans la demi-heure qui précède.'), { status: 400 });
  const md = MODES[mode] ? mode : 'tv';
  run(`INSERT INTO watching(user_id, match_id, mode, created_at, last_seen) VALUES(?,?,?,?,?)
       ON CONFLICT(user_id, match_id) DO UPDATE SET mode = excluded.mode, last_seen = excluded.last_seen`, user.id, m.id, md, Number(t), Number(t));
  return { mode: md };
}
// Décrocher : avant le coup d'envoi le pointage s'efface ; une fois le match lancé, il reste compté (on l'a bien regardé), on sort juste de la liste
function unwatch(user, matchId) {
  const m = get('SELECT status FROM matches WHERE id = ?', matchId);
  if (m && m.status === 'scheduled') run('DELETE FROM watching WHERE user_id = ? AND match_id = ?', user.id, matchId);
  else run('UPDATE watching SET last_seen = 0 WHERE user_id = ? AND match_id = ?', user.id, matchId);
  return { ok: true };
}

// Présence : prolongée tant que la page du match reste ouverte (au plus une écriture toutes les 2 minutes par joueur)
const beat = new Map();
function heartbeat(userId, matchId, t = now()) {
  const k = `${userId}:${matchId}`, last = beat.get(k) || 0;
  if (Number(t) - last < 2 * MIN) return;
  if (beat.size > 50000) beat.clear();
  beat.set(k, Number(t));
  run('UPDATE watching SET last_seen = ? WHERE user_id = ? AND match_id = ?', Number(t), userId, matchId);
}

// Qui regarde : moi, les membres de mes cliques, et le nombre total de joueurs devant le match
function watchers(user, m, t = now()) {
  const live = m.status === 'live' || m.status === 'scheduled';
  let mine = get('SELECT mode, synced, last_seen FROM watching WHERE user_id = ? AND match_id = ?', user.id, m.id);
  if (mine && live && !mine.last_seen) mine = null; // il a décroché
  if (mine && live) heartbeat(user.id, m.id, t);
  const since = live ? Number(t) - ACTIVE : 0; // après le match : tous ceux qui l'ont regardé
  const mates = all(`SELECT w.user_id AS userId, w.mode, w.synced FROM watching w WHERE w.match_id = ? AND w.last_seen >= ? AND w.user_id != ?
      AND EXISTS (SELECT 1 FROM league_members a JOIN league_members b ON b.league_id = a.league_id WHERE a.user_id = ? AND b.user_id = w.user_id) LIMIT 30`, m.id, since, user.id, user.id);
  const total = get('SELECT COUNT(*) AS c FROM watching WHERE match_id = ? AND last_seen >= ?', m.id, since).c;
  return { me: mine ? { mode: mine.mode, synced: !!mine.synced } : null, mates: mates.map((w) => ({ userId: w.userId, mode: w.mode, synced: !!w.synced })), total, modes: MODES };
}

module.exports = { MAX_DELAY, MODES, delayOf, setDelay, viewAt, maskRow, detailsOf, periodsOf, clockAt, syncFromClock, watch, unwatch, watchers };
