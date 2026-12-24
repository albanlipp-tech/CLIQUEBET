'use strict';
// La carrière d'un joueur : ses stats journée par journée, ses médailles (à paliers, comme des anneaux qu'on ferme) et son statut.
// Tout est recalculé à la demande à partir de ce qui existe déjà (pronos, duels, paris de potes, présence devant les matchs) :
// rien n'est stocké d'avance, sauf la date de déblocage de chaque palier, pour fêter les nouveaux à l'ouverture de l'app.
const { db, get, all, run, getConfig } = require('./db');
const { now, nowIso } = require('./time');
const { predictionPoints } = require('./scoring');
const board = require('./board');

db.exec(`CREATE TABLE IF NOT EXISTS user_awards (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  tier INTEGER NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (user_id, key, tier)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS visits (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_lm_inviter ON league_members(invited_by) WHERE invited_by IS NOT NULL;`);

// --- Utilisation de l'app : une ouverture comptée au plus toutes les 10 minutes par joueur -------
const seen = new Map();
function touch(userId, t = now()) {
  const last = seen.get(userId) || 0;
  if (Number(t) - last < 10 * 60e3) return;
  if (seen.size > 100000) seen.clear();
  seen.set(userId, Number(t));
  run('INSERT INTO visits(user_id, day, n) VALUES(?,?,1) ON CONFLICT(user_id, day) DO UPDATE SET n = n + 1', userId, new Date(Number(t)).toISOString().slice(0, 10));
}

// --- Les médailles ------------------------------------------------------------------
// tiers : les paliers à atteindre (bronze, argent, or, puis platine quand il y en a quatre)
const MEDALS = [
  { key: 'first', emoji: '🎬', name: 'Coup d\'envoi', desc: 'Poser son premier prono', tiers: [1], unit: 'prono' },
  { key: 'full', emoji: '🗓️', name: 'Feuille de match complète', desc: 'Pronostiquer tous les matchs d\'une journée', tiers: [1, 5, 15, 34], unit: 'journée' },
  { key: 'streak', emoji: '🔥', name: 'Série en cours', desc: 'Enchaîner les journées sans oublier un seul prono', tiers: [3, 5, 10, 20], unit: 'journée de suite' },
  { key: 'points', emoji: '💯', name: 'Compteur', desc: 'Accumuler des points sur la saison', tiers: [50, 150, 300, 500], unit: 'point' },
  { key: 'exact', emoji: '🎯', name: 'Sniper', desc: 'Trouver le score exact', tiers: [1, 5, 15, 40], unit: 'score exact' },
  { key: 'upset', emoji: '🦄', name: 'Contre la cote', desc: 'Trouver un score que personne n\'attendait (5 points)', tiers: [1, 3, 10], unit: 'coup' },
  { key: 'daring', emoji: '🎲', name: 'Casse-cou', desc: 'Réussir un pari osé (prime d\'audace)', tiers: [1, 5, 15], unit: 'pari osé' },
  { key: 'wild', emoji: '🤯', name: 'Score fou', desc: 'Trouver le score exact d\'un match à 5 buts ou plus', tiers: [1, 3], unit: 'score fou' },
  { key: 'bigday', emoji: '🚀', name: 'Journée de feu', desc: 'Marquer gros sur une seule journée', tiers: [10, 15, 20], unit: 'point sur une journée', best: true },
  { key: 'hot', emoji: '⚡', name: 'Main chaude', desc: 'Enchaîner les pronos gagnants', tiers: [3, 5, 8], unit: 'prono gagnant de suite', best: true },
  { key: 'top', emoji: '👑', name: 'Dans le gratin', desc: 'Finir une journée dans les 10 % des meilleurs joueurs', tiers: [1, 3, 10], unit: 'journée' },
  { key: 'duel', emoji: '⚔️', name: 'Duelliste', desc: 'Gagner son duel de la journée', tiers: [1, 5, 15], unit: 'duel gagné' },
  { key: 'wager', emoji: '🍻', name: 'Parole tenue', desc: 'Gagner un pari de potes', tiers: [1, 5, 10], unit: 'pari gagné' },
  { key: 'bonus', emoji: '✖️', name: 'Banco', desc: 'Poser un bonus ×2 sur un score exact', tiers: [1, 5, 15], unit: 'bonus gagnant' },
  { key: 'malus', emoji: '💣', name: 'Dynamiteur', desc: 'Faire sauter un malus sur sa clique', tiers: [1, 3], unit: 'malus réussi' },
  { key: 'fan', emoji: '❤️', name: 'Supporter jusqu\'au bout', desc: 'Trouver le score exact de son club de cœur', tiers: [1, 3, 10], unit: 'score exact' },
  { key: 'coaching', emoji: '🔄', name: 'Coup de coaching', desc: 'Changer un prono à la mi-temps et marquer', tiers: [1, 3], unit: 'coaching payant' },
  { key: 'early', emoji: '🐓', name: 'Prévoyant', desc: 'Poser un prono plus de 24 h avant le coup d\'envoi', tiers: [10, 50, 150], unit: 'prono' },
  { key: 'buzzer', emoji: '⏱️', name: 'Sur le gong', desc: 'Poser un prono dans les 5 dernières minutes', tiers: [1, 5], unit: 'prono' },
  { key: 'watch', emoji: '🛋️', name: 'Canapé d\'or', desc: 'Pointer devant un match en direct', tiers: [1, 10, 30], unit: 'match regardé' },
  { key: 'stadium', emoji: '🏟️', name: 'Au stade', desc: 'Pointer depuis les tribunes', tiers: [1, 5], unit: 'match au stade' },
  { key: 'sync', emoji: '📺', name: 'Zéro spoiler', desc: 'Caler l\'app sur sa télé pendant un match', tiers: [1], unit: 'match calé' },
  { key: 'recruit', emoji: '📣', name: 'Recruteur', desc: 'Faire venir des potes dans sa clique', tiers: [1, 3, 10], unit: 'pote recruté' },
  { key: 'profile', emoji: '🪪', name: 'Licence validée', desc: 'Photo de profil, club de cœur et paris de saison posés', tiers: [3], unit: 'élément' },
];
const TIER = ['', 'Bronze', 'Argent', 'Or', 'Platine'];
// Statut : une étoile par palier débloqué
const STATUS = [
  { at: 0, key: 'recrue', name: 'Recrue', emoji: '🌱' },
  { at: 3, key: 'remplacant', name: 'Remplaçant', emoji: '🪑' },
  { at: 8, key: 'titulaire', name: 'Titulaire', emoji: '👟' },
  { at: 15, key: 'cadre', name: 'Cadre du vestiaire', emoji: '🧱' },
  { at: 25, key: 'capitaine', name: 'Capitaine', emoji: '🎖️' },
  { at: 38, key: 'legende', name: 'Légende de la clique', emoji: '🐐' },
];

const sign = (h, a) => (h > a ? 'home' : h < a ? 'away' : 'draw');

// --- La saison d'un joueur, match par match --------------------------------------------
function career(userId) {
  return board.cached(`career:${userId}`, 20000, () => {
    const cfg = getConfig(), t = Number(now());
    const rows = all(`SELECT m.id, m.matchday, m.kickoff, m.status, m.home_id, m.away_id, m.home_score, m.away_score, m.odds_home, m.odds_draw, m.odds_away,
        p.home AS ph, p.away AS pa, p.bonus, p.malus, p.fan, p.ht, p.created_at AS pc, p.updated_at AS pu
      FROM matches m LEFT JOIN predictions p ON p.match_id = m.id AND p.user_id = ?
      WHERE m.matchday IS NOT NULL AND m.status NOT IN ('cancelled', 'postponed') ORDER BY m.kickoff, m.id`, userId);
    const watched = new Map(all('SELECT match_id, mode, synced FROM watching WHERE user_id = ?', userId).map((w) => [w.match_id, w]));
    const days = new Map();
    const tot = { preds: 0, exact: 0, upset: 0, daring: 0, wild: 0, bonus: 0, malus: 0, fan: 0, coaching: 0, early: 0, buzzer: 0, pts: 0, hot: 0, watch: 0, stadium: 0, sync: 0 };
    let run_ = 0;
    for (const r of rows) {
      if (!days.has(r.matchday)) days.set(r.matchday, { n: r.matchday, matches: 0, started: 0, finished: 0, posted: 0, forgotten: 0, won: 0, missed: 0, exact: 0, upset: 0, diff: 0, result: 0, dared: 0, daring: 0, wild: 0, bonus: 0, malus: 0, fan: 0, coached: 0, coaching: 0, watched: 0, pts: 0, best: null, first: r.kickoff, last: r.kickoff });
      const d = days.get(r.matchday);
      d.matches++; if (r.kickoff > d.last) d.last = r.kickoff;
      const begun = r.status === 'live' || r.status === 'finished' || Date.parse(r.kickoff) <= t;
      if (begun) d.started++;
      const w = watched.get(r.id);
      if (w) { d.watched++; tot.watch++; if (w.mode === 'stadium') tot.stadium++; if (w.synced) tot.sync++; }
      if (r.ph == null) { if (begun) d.forgotten++; continue; }
      d.posted++; tot.preds++;
      const lead = Date.parse(r.kickoff) - Date.parse(r.pc || r.pu || r.kickoff);
      if (lead >= 24 * 3600e3) tot.early++;
      if (!r.ht && Date.parse(r.kickoff) - Date.parse(r.pu || r.pc || 0) <= 5 * 60e3 && Date.parse(r.kickoff) >= Date.parse(r.pu || r.pc || 0)) tot.buzzer++;
      // Pari osé tenté : l'issue pronostiquée était cotée haut
      const o = { home: r.odds_home, draw: r.odds_draw, away: r.odds_away }[sign(r.ph, r.pa)];
      if (o && cfg.daringOdds && o >= cfg.daringOdds) d.dared++;
      if (r.ht) d.coached++;
      if (r.status !== 'finished' || r.home_score == null) continue;
      d.finished++;
      const res = predictionPoints({ home: r.ph, away: r.pa, bonus: r.bonus, malus: r.malus, fan: r.fan, ht: r.ht }, r, cfg);
      d.pts += res.pts; tot.pts += res.pts;
      if (res.kind === 'miss') { d.missed++; run_ = 0; } else { d.won++; run_++; if (run_ > tot.hot) tot.hot = run_; }
      if (res.kind === 'exact' || res.kind === 'upset') { d.exact++; tot.exact++; }
      if (res.kind === 'upset') { d.upset++; tot.upset++; }
      if (res.kind === 'diff') d.diff++;
      if (res.kind === 'result') d.result++;
      if (res.daring || res.kind === 'upset') { d.daring++; tot.daring++; }
      if (res.wild) { d.wild++; tot.wild++; }
      if (res.doubled) { d.bonus++; tot.bonus++; }
      if (res.malusHit) { d.malus++; tot.malus++; }
      if (res.fan) { d.fan++; tot.fan++; }
      if (r.ht && res.pts > 0) { d.coaching++; tot.coaching++; }
      if (res.pts > 0 && (!d.best || res.pts > d.best.pts)) d.best = { matchId: r.id, homeId: r.home_id, awayId: r.away_id, home: r.ph, away: r.pa, score: `${r.home_score}-${r.away_score}`, pts: res.pts, kind: res.kind, daring: res.daring, wild: res.wild, doubled: res.doubled };
    }
    return { days, tot };
  });
}

// Duels et paris de potes, toutes cliques confondues
function social(userId) {
  return board.cached(`social:${userId}`, 20000, () => {
    const lgs = all('SELECT l.* FROM leagues l JOIN league_members lm ON lm.league_id = l.id WHERE lm.user_id = ?', userId);
    // Les duels des journées terminées sont figés au premier calcul : on s'assure qu'ils le sont
    for (const lg of lgs) { try { require('./duels').compute(lg); } catch (e) { /* une clique sans duel ne bloque pas la vitrine */ } }
    const ids = lgs.map((l) => l.id), marks = ids.map(() => '?').join(',');
    const duels = !ids.length ? [] : all(`SELECT matchday, a, b, sa, sb FROM duel_results WHERE league_id IN (${marks}) AND (a = ? OR b = ?)`, ...ids, userId, userId).map((d) => { const mine = d.a === userId ? d.sa : d.sb, opp = d.a === userId ? d.sb : d.sa; return { matchday: d.matchday, res: mine > opp ? 'won' : mine < opp ? 'lost' : 'draw' }; });
    const wagers = !ids.length ? [] : all(`SELECT matchday, winner_id, status FROM wagers WHERE league_id IN (${marks}) AND (from_id = ? OR to_id = ?) AND status IN ('won', 'draw')`, ...ids, userId, userId).map((w) => ({ matchday: w.matchday, res: w.status === 'draw' ? 'draw' : w.winner_id === userId ? 'won' : 'lost' }));
    const recruits = get('SELECT COUNT(DISTINCT user_id) AS c FROM league_members WHERE invited_by = ? AND user_id != ?', userId, userId).c;
    const u = get('SELECT photo, fav_team FROM users WHERE id = ?', userId) || {};
    const season = get('SELECT 1 AS x FROM season_bets WHERE user_id = ?', userId);
    return { duels, wagers, recruits, profile: (u.photo ? 1 : 0) + (u.fav_team ? 1 : 0) + (season ? 1 : 0) };
  });
}

// --- Les stats d'une journée, prêtes à partager -----------------------------------------
function dayStats(user, n) {
  const c = career(user.id), d = c.days.get(Number(n));
  if (!d) return null;
  const s = social(user.id);
  const duel = s.duels.filter((x) => x.matchday === d.n), wag = s.wagers.filter((x) => x.matchday === d.n);
  const from = new Date(Date.parse(d.first) - 3 * 86400e3).toISOString().slice(0, 10), to = new Date(Date.parse(d.last) + 86400e3).toISOString().slice(0, 10);
  const v = get('SELECT COUNT(*) AS days, COALESCE(SUM(n), 0) AS opens FROM visits WHERE user_id = ? AND day BETWEEN ? AND ?', user.id, from, to);
  const md = get('SELECT pts FROM user_md_scores WHERE user_id = ? AND matchday = ?', user.id, d.n);
  const players = md ? board.rankOf(md.pts, d.n) : null;
  // Le titre de la journée : ce qui la résume le mieux, du plus flatteur au plus taquin
  const rate = d.finished ? Math.round((d.won / d.finished) * 100) : null;
  let title = null;
  if (d.finished) {
    if (d.exact >= 3) title = ['🎯', 'Le Sniper', `${d.exact} scores exacts sur une journée`];
    else if (d.daring >= 2) title = ['🎲', 'Le Casse-cou', `${d.daring} paris osés réussis`];
    else if (d.wild) title = ['🤯', 'Le Devin', 'Un score fou trouvé au but près'];
    else if (d.upset) title = ['🦄', 'Le Contre-pied', 'Un score que personne n\'attendait'];
    else if (d.posted === d.matches && rate >= 75) title = ['🤖', 'La Machine', `${rate} % de pronos gagnants`];
    else if (d.exact >= 2) title = ['🎯', 'L\'Œil du tigre', `${d.exact} scores exacts`];
    else if (duel.some((x) => x.res === 'won') && wag.some((x) => x.res === 'won')) title = ['⚔️', 'Le Patron', 'Duel et pari de potes gagnés'];
    else if (d.pts >= 10) title = ['🚀', 'En feu', `${d.pts} points sur la journée`];
    else if (d.coaching) title = ['🔄', 'Le Tacticien', 'Un coaching de mi-temps payant'];
    else if (rate >= 60) title = ['📈', 'La Valeur sûre', `${rate} % de pronos gagnants`];
    else if (d.forgotten >= Math.ceil(d.matches / 2)) title = ['👻', 'Le Fantôme', `${d.forgotten} pronos oubliés`];
    else if (d.pts === 0 && d.finished >= 3) title = ['🥶', 'Le Chat noir', 'Zéro point : ça ne peut que remonter'];
    else title = ['🧢', 'Le Besogneux', 'Des points grattés un par un'];
  }
  return {
    matchday: d.n, complete: d.finished + d.forgotten >= d.matches && d.started === d.matches, matches: d.matches, started: d.started,
    pts: md ? md.pts : d.pts, posted: d.posted, forgotten: d.forgotten, finished: d.finished, won: d.won, missed: d.missed, rate,
    exact: d.exact, upset: d.upset, diff: d.diff, result: d.result, dared: d.dared, daring: d.daring, wild: d.wild, bonus: d.bonus, malus: d.malus, fan: d.fan,
    coached: d.coached, coaching: d.coaching, watched: d.watched, best: d.best,
    duel: duel.length ? { won: duel.filter((x) => x.res === 'won').length, lost: duel.filter((x) => x.res === 'lost').length, draw: duel.filter((x) => x.res === 'draw').length } : null,
    wagers: wag.length ? { won: wag.filter((x) => x.res === 'won').length, lost: wag.filter((x) => x.res === 'lost').length, draw: wag.filter((x) => x.res === 'draw').length } : null,
    app: { days: v.days, opens: v.opens },
    rank: players, players: md ? board.playerCount() : null,
    title: title ? { emoji: title[0], name: title[1], why: title[2] } : null,
  };
}

// --- Médailles et statut --------------------------------------------------------------
function values(userId) {
  const c = career(userId), s = social(userId);
  const days = [...c.days.values()].sort((a, b) => a.n - b.n);
  // Journées complètes et série en cours (une journée entamée où il manque un prono casse la série)
  const begun = days.filter((d) => d.started > 0);
  const full = begun.filter((d) => d.started === d.matches && d.posted === d.matches).length;
  let streak = 0, bestStreak = 0;
  for (const d of begun) { if (d.forgotten === 0 && d.posted > 0) { streak++; if (streak > bestStreak) bestStreak = streak; } else streak = 0; }
  let top = 0;
  for (const r of all('SELECT matchday, pts FROM user_md_scores WHERE user_id = ? AND pts > 0', userId)) {
    const d = c.days.get(r.matchday);
    if (!d || d.finished + d.forgotten < d.matches) continue; // journée pas finie
    const players = board.cached(`mdPlayers:${r.matchday}`, 60000, () => get('SELECT COUNT(*) AS c FROM user_md_scores WHERE matchday = ?', r.matchday).c);
    if (players >= 10 && board.rankOf(r.pts, r.matchday) <= Math.max(1, Math.floor(players / 10))) top++;
  }
  return {
    first: c.tot.preds, full, streak: bestStreak, streakNow: streak, points: Math.max(0, c.tot.pts), exact: c.tot.exact, upset: c.tot.upset, daring: c.tot.daring, wild: c.tot.wild,
    bigday: Math.max(0, ...days.map((d) => d.pts)), hot: c.tot.hot, top, duel: s.duels.filter((x) => x.res === 'won').length, wager: s.wagers.filter((x) => x.res === 'won').length,
    bonus: c.tot.bonus, malus: c.tot.malus, fan: c.tot.fan, coaching: c.tot.coaching, early: c.tot.early, buzzer: c.tot.buzzer, watch: c.tot.watch, stadium: c.tot.stadium, sync: c.tot.sync,
    recruit: s.recruits, profile: s.profile,
  };
}

// La vitrine du joueur. `mark` : on note les nouveaux paliers (et on les renvoie dans `fresh` pour les fêter).
function showcase(userId, { mark = false } = {}) {
  const v = values(userId);
  const had = new Map(all('SELECT key, tier, at FROM user_awards WHERE user_id = ?', userId).map((r) => [`${r.key}:${r.tier}`, r.at]));
  const fresh = [];
  const medals = MEDALS.map((m) => {
    const value = v[m.key] || 0, tier = m.tiers.filter((x) => value >= x).length;
    if (mark) for (let i = 1; i <= tier; i++) if (!had.has(`${m.key}:${i}`)) { const at = nowIso(); run('INSERT OR IGNORE INTO user_awards(user_id, key, tier, at) VALUES(?,?,?,?)', userId, m.key, i, at); had.set(`${m.key}:${i}`, at); fresh.push({ key: m.key, tier: i }); }
    return { key: m.key, emoji: m.emoji, name: m.name, desc: m.desc, unit: m.unit, tiers: m.tiers, tier, tierName: tier ? (m.tiers.length === 1 ? 'Débloquée' : TIER[tier]) : null, value, best: !!m.best,
      next: tier < m.tiers.length ? m.tiers[tier] : null, at: tier ? had.get(`${m.key}:${tier}`) || null : null };
  });
  const stars = medals.reduce((n, m) => n + m.tier, 0), max = MEDALS.reduce((n, m) => n + m.tiers.length, 0);
  const idx = STATUS.filter((s) => stars >= s.at).length - 1;
  const status = { ...STATUS[idx], level: idx + 1, levels: STATUS.length, stars, max, next: STATUS[idx + 1] ? { name: STATUS[idx + 1].name, emoji: STATUS[idx + 1].emoji, at: STATUS[idx + 1].at, missing: STATUS[idx + 1].at - stars } : null, ladder: STATUS.map((s) => ({ name: s.name, emoji: s.emoji, at: s.at })) };
  // Les premières médailles d'un compte déjà actif ne sont pas « nouvelles » d'un coup : on ne fête que les 3 plus belles
  const byKey = new Map(medals.map((m) => [m.key, m]));
  const top = fresh.filter((f) => byKey.get(f.key).tier === f.tier).sort((a, b) => b.tier - a.tier).slice(0, 3).map((f) => ({ ...byKey.get(f.key) }));
  return { status, medals, fresh: top, streakNow: v.streakNow };
}

// Version courte pour la fiche d'un pote : son statut et ses plus belles médailles
function brief(userId) {
  const s = showcase(userId);
  return { status: { name: s.status.name, emoji: s.status.emoji, level: s.status.level, stars: s.status.stars }, medals: s.medals.filter((m) => m.tier).sort((a, b) => b.tier - a.tier || a.name.localeCompare(b.name, 'fr')).slice(0, 8).map((m) => ({ key: m.key, emoji: m.emoji, name: m.name, tier: m.tier, tierName: m.tierName, tiers: m.tiers.length })) };
}

module.exports = { MEDALS, STATUS, touch, career, dayStats, showcase, brief, values };
