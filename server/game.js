'use strict';
// Logique du jeu : journées, pronos, visibilité, jokers, profils, duels, paris de saison.
const { get, all, allIn, run, tx, getSetting, getConfig } = require('./db');
const { now, nowIso } = require('./time');
const tvsync = require('./tvsync');
const { predictionPoints, seasonPoints, normName } = require('./scoring');
const stats = require('./stats');
const board = require('./board');
const leagues = require('./leagues');

const { HttpError, fail } = leagues;
const { isStarted, hasScore, cached } = board;

const teamList = () => cached('teams', 60000, () => all('SELECT id, name, abbr, color, alt_color AS altColor, logo_v FROM teams WHERE id IN (SELECT home_id FROM matches UNION SELECT away_id FROM matches) ORDER BY name')
  .map(({ logo_v, ...t }) => ({ ...t, logo: require('./logos').urlOf({ id: t.id, logo_v }) })));

function matchdayList(userId) {
  const t = new Date(now()).toISOString();
  const shared = cached('mdlist', 10000, () => all(`
    SELECT matchday AS n, COUNT(*) AS total, MIN(kickoff) AS first, MAX(kickoff) AS last,
           SUM(status = 'finished') AS finished, SUM(status = 'live') AS live,
           SUM(status IN ('postponed','cancelled')) AS off, SUM(status = 'scheduled' AND kickoff <= ?) AS started
    FROM matches WHERE matchday IS NOT NULL GROUP BY matchday ORDER BY matchday`, t));
  const mine = new Map(all(
    `SELECT m.matchday AS n, COUNT(*) AS c FROM predictions p JOIN matches m ON m.id = p.match_id WHERE p.user_id = ? GROUP BY m.matchday`,
    userId).map((r) => [r.n, r.c]));
  const list = shared.map((r) => {
    const state = r.finished + r.off >= r.total ? 'done' : (r.live > 0 || r.finished > 0 || r.started > 0) ? 'live' : 'upcoming';
    return { n: r.n, total: r.total, first: r.first, last: r.last, state, liveNow: r.live > 0, myPreds: mine.get(r.n) || 0 };
  });
  const cur = list.find((d) => d.state !== 'done') || list[list.length - 1];
  return { list, current: cur ? cur.n : null };
}

function jokers(userId, matchday, cfg = getConfig()) {
  const used = get(
    `SELECT COALESCE(SUM(p.bonus), 0) AS b, COALESCE(SUM(p.malus), 0) AS m FROM predictions p JOIN matches x ON x.id = p.match_id
     WHERE p.user_id = ? AND x.matchday = ?`, userId, matchday);
  const spies = all('SELECT target_id, matchday FROM spies WHERE user_id = ?', userId);
  return {
    bonusUsed: used.b, bonusMax: cfg.bonusPerMatchday,
    malusUsed: used.m, malusMax: cfg.malusPerMatchday, malusPenalty: cfg.malusPenalty,
    spiesLeft: Math.max(0, cfg.spiesPerSeason - spies.length), spiesMax: cfg.spiesPerSeason,
    spied: spies.filter((s) => s.matchday === matchday).map((s) => s.target_id),
    halftimeMax: cfg.halftimeChange > 0 ? 1 : 0,
    halftimeUsed: (get('SELECT match_id FROM ht_uses WHERE user_id = ? AND matchday = ?', userId, matchday) || {}).match_id || null,
  };
}

const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

// Tendance générale : répartition des pronos de tous les joueurs, révélée au coup d'envoi
function crowd(matchId) {
  return cached(`crowd:${matchId}`, 30000, () => {
    const rows = all('SELECT home, away, n FROM pred_counts WHERE match_id = ? AND n > 0', matchId);
    let n = 0, h = 0, d = 0, a = 0;
    for (const r of rows) { n += r.n; if (r.home > r.away) h += r.n; else if (r.home === r.away) d += r.n; else a += r.n; }
    if (!n) return null;
    const pct = (x) => Math.round((x / n) * 100);
    return { n, home: pct(h), draw: pct(d), away: pct(a), top: rows.sort((x, y) => y.n - x.n).slice(0, 3).map((r) => ({ home: r.home, away: r.away, pct: pct(r.n) })) };
  });
}

// Avant le match : la probabilité de chaque score (cotes, modèle, matchs comparables depuis 1993)
function chances(m, cfg) {
  return cached(`chances:${m.id}`, 300000, () => {
    const M = stats.build(), odds = m.odds_home ? { home: m.odds_home, draw: m.odds_draw, away: m.odds_away } : null;
    const x = stats.predict(M, m.home_id, m.away_id, odds, cfg);
    return x ? { top: x.topScores.slice(0, 4).map((s) => ({ h: s.h, a: s.a })), grid: x.grid, seen: x.seen, similar: x.similar, market: x.fromMarket } : null;
  });
}

function matchView(m, user, preds, spied, cfg, t) {
  const started = isStarted(m, t);
  const scored = hasScore(m);
  const view = (p) => ({ userId: p.user_id, home: p.home, away: p.away, bonus: !!p.bonus, malus: !!p.malus, fan: !!p.fan, ht: p.ht ? { home: p.ht_home, away: p.ht_away } : null, points: scored ? predictionPoints(p, m, cfg) : null });
  const mine = preds.find((p) => p.user_id === user.id);
  // Avant le coup d'envoi : personne ne voit les pronos des autres (sauf espionnage)
  const others = started
    ? preds.filter((p) => p.user_id !== user.id).map(view)
    : preds.filter((p) => spied.has(p.user_id)).map((p) => ({ ...view(p), spied: true }));
  return {
    id: m.id, matchday: m.matchday, kickoff: m.kickoff, status: m.status, clock: m.clock,
    homeId: m.home_id, awayId: m.away_id,
    homeScore: scored ? m.home_score : null, awayScore: scored ? m.away_score : null,
    odds: m.odds_home ? { home: m.odds_home, draw: m.odds_draw, away: m.odds_away } : null,
    venue: m.venue || null,
    broadcaster: m.broadcaster || cfg.defaultBroadcaster || null,
    tv: require('./broadcasters').of(m.broadcaster || cfg.defaultBroadcaster),
    weather: require('./weather').of(m.id),
    goals: started ? parse(m.goals) || [] : [],
    highlights: m.highlights_url || null,
    started, predCount: preds.length,
    halftime: halftimeOpen(m),
    mine: mine ? view(mine) : null,
    others,
    malusHits: scored ? preds.filter((p) => predictionPoints(p, m, cfg).malusHit).map((p) => p.user_id) : [],
    crowd: started ? crowd(m.id) : null,
    chances: started || m.status !== 'scheduled' ? null : chances(m, cfg),
  };
}

// Vue d'une journée. Avec une ligue : on y voit (après le coup d'envoi) les pronos de ses membres.
function matchdayView(user, n, leagueId = null) {
  const cfg = getConfig();
  const t = now();
  const base = cached(`md:${n}`, 3000, () => {
    const ms = all('SELECT * FROM matches WHERE matchday = ? ORDER BY kickoff, id', n);
    const M = stats.build();
    const mini = (id) => { const x = M.T.get(id); return x ? { rank: x.rank, form: x.games.slice(-5).map((g) => g.res) } : null; };
    return { ms, ctx: new Map(ms.map((m) => [m.id, { home: mini(m.home_id), away: mini(m.away_id) }])) };
  });
  if (!base.ms.length) fail(404, 'Journée introuvable.');
  const ids = base.ms.map((m) => m.id);
  const league = leagueId ? leagues.mustBeMember(leagueId, user.id) : null;
  const jk = jokers(user.id, n, cfg);
  const spied = new Set(jk.spied);
  const botId = getSetting('bot_user_id');
  const who = [...new Set([user.id, ...(league ? leagues.idsOf(league.id) : []), ...spied, ...(botId ? [botId] : [])])];
  const preds = allIn('SELECT user_id, match_id, home, away, bonus, malus, fan, ht, ht_home, ht_away FROM predictions WHERE user_id IN (??) AND match_id IN (??)', who, ids);
  const favs = league ? board.membersOf(league.id).filter((u) => u.favTeam) : [];
  const duel = league ? require('./duels').mine(league, user.id, n) : null;
  const members = league ? new Set(leagues.idsOf(league.id)) : new Set([user.id]);
  // Réactions de la clique sur les pronos révélés
  const reacts = new Map();
  if (league) {
    for (const r of allIn('SELECT match_id, target_id, user_id, emoji FROM reactions WHERE league_id = ? AND match_id IN (??)', league.id, ids)) {
      const k = `${r.match_id}:${r.target_id}`;
      if (!reacts.has(k)) reacts.set(k, []);
      reacts.get(k).push(r);
    }
  }
  const reactionsOf = (matchId, targetId) => {
    const list = reacts.get(`${matchId}:${targetId}`) || [];
    const by = new Map();
    list.forEach((r) => by.set(r.emoji, (by.get(r.emoji) || 0) + 1));
    return { counts: [...by].map(([emoji, n]) => ({ emoji, n })), mine: (list.find((r) => r.user_id === user.id) || {}).emoji || null };
  };
  return {
    matchday: n,
    league: league ? { id: league.id, name: league.name } : null,
    serverTime: new Date(t).toISOString(),
    matches: base.ms.map((m0) => {
      // Synchro télé : ce joueur voit le match avec le retard de sa télé (le verrouillage des pronos reste à l'heure réelle)
      const m = tvsync.maskRow(m0, user.tvDelay, t);
      const here = preds.filter((p) => p.match_id === m.id);
      const started = isStarted(m, t);
      // Dans la ligue : pronos des membres ; avant le coup d'envoi, seuls les joueurs espionnés sont révélés
      const visible = here.filter((p) => p.user_id === user.id || (started ? members.has(p.user_id) : spied.has(p.user_id)));
      const v = matchView(m, user, visible, spied, cfg, t);
      v.halftime = halftimeOpen(m0);
      if (m !== m0) v.tvDelayed = user.tvDelay;
      v.predCount = here.filter((p) => members.has(p.user_id)).length;
      // Le prono du Coach (l'algorithme) est révélé au coup d'envoi, comme celui de tout le monde
      const bot = started && botId ? here.find((p) => p.user_id === botId) : null;
      v.coach = bot ? { home: bot.home, away: bot.away, points: hasScore(m) ? predictionPoints(bot, m, cfg) : null } : null;
      v.ctx = base.ctx.get(m.id);
      v.myClub = user.favTeam === m.home_id || user.favTeam === m.away_id;
      // Derby de clochers : des membres de la clique supportent les deux équipes
      const dh = favs.filter((u) => u.favTeam === m.home_id).map((u) => u.id), da = favs.filter((u) => u.favTeam === m.away_id).map((u) => u.id);
      v.derby = dh.length && da.length ? { home: dh, away: da, stake: cfg.derbyStake } : null;
      if (league && started) { if (v.mine) v.mine.reactions = reactionsOf(m.id, user.id); v.others.forEach((o) => { o.reactions = reactionsOf(m.id, o.userId); }); }
      return v;
    }),
    jokers: jk, duel,
    playerCount: members.size,
    reactions: REACTIONS,
  };
}

// Réagir au prono d'un membre de sa clique, une fois le match commencé (emoji = null pour retirer)
const REACTIONS = ['🔥', '😂', '🤡', '🧠', '😱', '👏'];
function react(user, leagueId, matchId, targetId, emoji) {
  const lg = leagues.mustBeMember(leagueId, user.id);
  if (!leagues.memberOf(lg.id, targetId)) fail(404, 'Joueur introuvable dans cette clique.');
  const m = get('SELECT id, kickoff, status FROM matches WHERE id = ?', matchId);
  if (!m) fail(404, 'Match introuvable.');
  if (!isStarted(m)) fail(409, 'Les réactions s\'ouvrent au coup d\'envoi.');
  if (!get('SELECT 1 AS x FROM predictions WHERE user_id = ? AND match_id = ?', targetId, matchId)) fail(404, 'Pas de prono à commenter.');
  if (emoji == null || emoji === '') run('DELETE FROM reactions WHERE league_id = ? AND match_id = ? AND target_id = ? AND user_id = ?', lg.id, matchId, targetId, user.id);
  else {
    if (!REACTIONS.includes(emoji)) fail(400, 'Réaction inconnue.');
    run(`INSERT INTO reactions(league_id, match_id, target_id, user_id, emoji) VALUES(?,?,?,?,?)
         ON CONFLICT(league_id, match_id, target_id, user_id) DO UPDATE SET emoji = excluded.emoji`, lg.id, matchId, targetId, user.id, emoji);
  }
  return { ok: true };
}

function bumpCount(matchId, home, away, d) {
  run('INSERT INTO pred_counts(match_id, home, away, n) VALUES(?,?,?,?) ON CONFLICT(match_id, home, away) DO UPDATE SET n = MAX(0, n + excluded.n)', matchId, home, away, d);
}

function savePrediction(user, matchId, body) {
  const m = get('SELECT id, matchday, kickoff, status, home_id, away_id FROM matches WHERE id = ?', matchId);
  if (!m) fail(404, 'Match introuvable.');
  if (isStarted(m)) fail(409, 'Trop tard : le match a commencé, ton prono est verrouillé.');
  if (typeof body.home !== 'number' || typeof body.away !== 'number') fail(400, 'Score invalide.');
  const home = body.home, away = body.away;
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0 || home > 15 || away > 15) fail(400, 'Score invalide.');
  const cfg = getConfig();
  return tx(() => {
    const ex = get('SELECT home, away, bonus, malus FROM predictions WHERE user_id = ? AND match_id = ?', user.id, matchId);
    const bonus = body.bonus === undefined ? (ex ? ex.bonus : 0) : body.bonus ? 1 : 0;
    const malus = body.malus === undefined ? (ex ? ex.malus : 0) : body.malus ? 1 : 0;
    if (bonus || malus) {
      const others = get(
        `SELECT COALESCE(SUM(p.bonus), 0) AS b, COALESCE(SUM(p.malus), 0) AS m FROM predictions p JOIN matches x ON x.id = p.match_id
         WHERE p.user_id = ? AND x.matchday = ? AND p.match_id <> ?`, user.id, m.matchday, matchId);
      if (bonus && others.b >= cfg.bonusPerMatchday) fail(400, `Tu as déjà posé tes ${cfg.bonusPerMatchday} bonus sur cette journée.`);
      if (malus && others.m >= cfg.malusPerMatchday) fail(400, cfg.malusPerMatchday ? 'Tu as déjà posé ton malus sur cette journée.' : 'Les malus sont désactivés.');
    }
    const ts = nowIso();
    const fav = (get('SELECT fav_team FROM users WHERE id = ?', user.id) || {}).fav_team;
    const fan = fav && (fav === m.home_id || fav === m.away_id) ? 1 : 0;
    run(`INSERT INTO predictions(user_id, match_id, home, away, bonus, malus, fan, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)
         ON CONFLICT(user_id, match_id) DO UPDATE SET home = excluded.home, away = excluded.away, bonus = excluded.bonus, malus = excluded.malus, fan = excluded.fan, updated_at = excluded.updated_at`,
      user.id, matchId, home, away, bonus, malus, fan, ts, ts);
    if (!ex) bumpCount(matchId, home, away, 1);
    else if (ex.home !== home || ex.away !== away) { bumpCount(matchId, ex.home, ex.away, -1); bumpCount(matchId, home, away, 1); }
    return { ok: true, prediction: { home, away, bonus: !!bonus, malus: !!malus, fan: !!fan }, jokers: jokers(user.id, m.matchday, cfg) };
  });
}

// --- Coaching de mi-temps --------------------------------------------------
// Une fois par journée, pendant la pause d'un match, on peut changer son prono sur ce match.
// Règles : il faut avoir pronostiqué avant le coup d'envoi ; le bonus ×2 et le malus posés restent en place ;
// le prono changé ne peut plus valoir « contre la cote » (3 points au plus pour le score exact) ; toute la clique le voit.
const halftimeOpen = (m) => m.status === 'live' && m.clock === 'MT';
function halftimeChange(user, matchId, body) {
  const cfg = getConfig();
  if (!(cfg.halftimeChange > 0)) fail(403, 'Le coaching de mi-temps est désactivé.');
  const m = get('SELECT id, matchday, status, clock, home_id, away_id, home_score, away_score FROM matches WHERE id = ?', matchId);
  if (!m) fail(404, 'Match introuvable.');
  if (!halftimeOpen(m)) fail(409, m.status === 'live' ? 'Le coaching se joue pendant la mi-temps : la pause est finie (ou pas encore sifflée).' : 'Le coaching se joue pendant la mi-temps du match.');
  if (typeof body.home !== 'number' || typeof body.away !== 'number') fail(400, 'Score invalide.');
  const home = body.home, away = body.away;
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0 || home > 15 || away > 15) fail(400, 'Score invalide.');
  if (m.home_score != null && (home < m.home_score || away < m.away_score)) fail(400, `Impossible : il y a déjà ${m.home_score}-${m.away_score} à la pause.`);
  const out = tx(() => {
    const ex = get('SELECT home, away, bonus, malus, fan FROM predictions WHERE user_id = ? AND match_id = ?', user.id, matchId);
    if (!ex) fail(400, 'Le coaching change un prono posé avant le coup d\'envoi : tu n\'avais rien joué sur ce match.');
    if (ex.home === home && ex.away === away) fail(400, 'C\'est déjà ton prono.');
    try { run('INSERT INTO ht_uses(user_id, matchday, match_id, created_at) VALUES(?,?,?,?)', user.id, m.matchday, matchId, nowIso()); } catch (e) {
      if (/UNIQUE|PRIMARY/i.test(e.message)) fail(409, 'Tu as déjà utilisé ton coaching de mi-temps sur cette journée.');
      throw e;
    }
    run('UPDATE predictions SET home = ?, away = ?, ht = 1, ht_home = ?, ht_away = ?, updated_at = ? WHERE user_id = ? AND match_id = ?', home, away, ex.home, ex.away, nowIso(), user.id, matchId);
    bumpCount(matchId, ex.home, ex.away, -1); bumpCount(matchId, home, away, 1);
    return { from: { home: ex.home, away: ex.away }, prediction: { home, away, bonus: !!ex.bonus, malus: !!ex.malus, fan: !!ex.fan, ht: { home: ex.home, away: ex.away } } };
  });
  // La clique est prévenue : un changement de prono en douce, ce n'est pas l'esprit
  const mine = leagues.listFor(user.id);
  for (const l of mine) board.drop(`lb:${l.id}:`);
  const tn = (id) => get('SELECT name FROM teams WHERE id = ?', id).name;
  const told = new Set([user.id]);
  for (const l of mine) {
    for (const id of leagues.idsOf(l.id)) {
      if (told.has(id) || told.size > 60) continue;
      told.add(id);
      require('./notify').notify(id, { title: `🔄 ${user.username} change son prono à la mi-temps`, body: `${tn(m.home_id)} – ${tn(m.away_id)} : ${out.from.home}-${out.from.away} devient ${home}-${away}. Son coaching de la journée est grillé.`, url: `/#/match/${m.matchday}/${m.id}/clique`, tag: `ht-${m.id}-${user.id}` }, 'league');
    }
  }
  return { ok: true, ...out, jokers: jokers(user.id, m.matchday, cfg) };
}

function deletePrediction(user, matchId) {
  const m = get('SELECT id, matchday, kickoff, status FROM matches WHERE id = ?', matchId);
  if (!m) fail(404, 'Match introuvable.');
  if (isStarted(m)) fail(409, 'Trop tard : le match a commencé.');
  tx(() => {
    const ex = get('SELECT home, away FROM predictions WHERE user_id = ? AND match_id = ?', user.id, matchId);
    if (!ex) return;
    run('DELETE FROM predictions WHERE user_id = ? AND match_id = ?', user.id, matchId);
    bumpCount(matchId, ex.home, ex.away, -1);
  });
  return { ok: true, jokers: jokers(user.id, m.matchday) };
}

// Remplissage express : pose le prono du Coach (meilleure espérance de points) sur les matchs encore vides
function autofill(user, n) {
  const cfg = getConfig();
  const t = now();
  const mine = new Set(all('SELECT p.match_id FROM predictions p JOIN matches m ON m.id = p.match_id WHERE p.user_id = ? AND m.matchday = ?', user.id, n).map((r) => r.match_id));
  let filled = 0;
  for (const m of all('SELECT id, kickoff, status FROM matches WHERE matchday = ? ORDER BY kickoff', n)) {
    if (mine.has(m.id) || isStarted(m, t)) continue;
    const pv = stats.matchPreview(m.id, cfg);
    const pick = pv && pv.model && pv.model.picks[0];
    if (!pick) continue;
    savePrediction(user, m.id, { home: pick.h, away: pick.a });
    filled++;
  }
  return filled;
}

// Le Coach joue aussi : son prono est posé juste avant le coup d'envoi (aucun avantage, aucune triche possible)
function ensureCoach() {
  let id = getSetting('bot_user_id');
  if (!id || !get('SELECT 1 AS x FROM users WHERE id = ?', id)) {
    const ex = get(`SELECT id FROM users WHERE pass_hash = 'bot'`);
    const free = !get(`SELECT 1 AS x FROM users WHERE username_lc = 'le coach'`);
    id = ex ? ex.id : Number(run(`INSERT INTO users(username, username_lc, pass_hash, is_admin, emoji, created_at) VALUES(?, ?, 'bot', 0, '🤖', ?)`,
      free ? 'Le Coach' : 'Coach Cliquebet', free ? 'le coach' : 'coach cliquebet', nowIso()).lastInsertRowid);
    run('INSERT OR IGNORE INTO user_scores(user_id) VALUES(?)', id);
    require('./db').setSetting('bot_user_id', id);
  }
  return id;
}
function coachPlays() {
  const id = ensureCoach();
  const cfg = getConfig();
  const t = now();
  let n = 0;
  for (const m of all(`SELECT id FROM matches WHERE status = 'scheduled' AND kickoff > ? AND kickoff <= ? AND id NOT IN (SELECT match_id FROM predictions WHERE user_id = ?)`,
    new Date(t).toISOString(), new Date(t + 20 * 60e3).toISOString(), id)) {
    const pv = stats.matchPreview(m.id, cfg);
    const pick = pv && pv.model && pv.model.picks[0];
    if (!pick) continue;
    run('INSERT OR IGNORE INTO predictions(user_id, match_id, home, away, created_at, updated_at) VALUES(?,?,?,?,?,?)', id, m.id, pick.h, pick.a, nowIso(), nowIso());
    n++;
  }
  return n;
}

// Club de cœur : choisi une fois pour la saison. Le bonus supporter s'applique aux matchs qui n'ont pas commencé.
function setFavTeam(user, teamId) {
  const id = Number(teamId);
  if (!teamList().some((t) => t.id === id)) fail(400, 'Club inconnu.');
  const u = get('SELECT fav_team FROM users WHERE id = ?', user.id);
  if (u.fav_team && u.fav_team !== id) fail(409, 'Ton club de cœur est choisi pour toute la saison.');
  if (u.fav_team === id) return { ok: true, favTeam: id };
  const ts = nowIso();
  tx(() => {
    run('UPDATE users SET fav_team = ?, fav_at = ? WHERE id = ?', id, ts, user.id);
    run(`UPDATE predictions SET fan = 1 WHERE user_id = ? AND match_id IN (SELECT id FROM matches WHERE (home_id = ? OR away_id = ?) AND status = 'scheduled' AND kickoff > ?)`, user.id, id, id, ts);
  });
  for (const l of require('./leagues').listFor(user.id)) board.drop(`lb:${l.id}:`);
  return { ok: true, favTeam: id };
}

// Espionnage : voir avant le coup d'envoi les pronos d'un joueur de l'une de ses cliques
function useSpy(user, targetId, matchday) {
  const cfg = getConfig();
  if (targetId === user.id) fail(400, 'Tu ne peux pas t\'espionner toi-même.');
  if (!get('SELECT 1 AS x FROM users WHERE id = ?', targetId) || !leagues.shareLeague(user.id, targetId)) fail(404, 'Tu ne peux espionner qu\'un joueur de l\'une de tes cliques.');
  const ms = all('SELECT id, kickoff, status FROM matches WHERE matchday = ?', matchday);
  if (!ms.length) fail(404, 'Journée introuvable.');
  if (!ms.some((m) => !isStarted(m))) fail(400, 'Tous les matchs de cette journée ont commencé : plus rien à espionner.');
  return tx(() => {
    if (get('SELECT 1 AS x FROM spies WHERE user_id = ? AND target_id = ? AND matchday = ?', user.id, targetId, matchday)) fail(400, 'Tu espionnes déjà ce joueur sur cette journée.');
    const used = get('SELECT COUNT(*) AS c FROM spies WHERE user_id = ?', user.id).c;
    if (used >= cfg.spiesPerSeason) fail(400, 'Tu n\'as plus d\'espionnage disponible cette saison.');
    run('INSERT INTO spies(user_id, target_id, matchday, created_at) VALUES(?,?,?,?)', user.id, targetId, matchday, nowIso());
    return { ok: true };
  });
}

const PRED_JOIN = `SELECT p.*, m.kickoff, m.status, m.home_id, m.away_id, m.home_score, m.away_score, m.odds_home, m.odds_draw, m.odds_away, m.matchday
                   FROM predictions p JOIN matches m ON m.id = p.match_id`;

function playerProfile(viewer, userId) {
  const row = board.scoreRow(userId);
  if (!row) fail(404, 'Joueur introuvable.');
  const cfg = getConfig();
  const t = now();
  // Seuls les pronos des matchs commencés sont visibles
  const recent = all(`${PRED_JOIN} WHERE p.user_id = ? ORDER BY m.kickoff DESC`, userId)
    .filter((p) => isStarted(p, t))
    .slice(0, 12)
    .map((p) => ({
      matchId: p.match_id, matchday: p.matchday, kickoff: p.kickoff, homeId: p.home_id, awayId: p.away_id,
      homeScore: hasScore(p) ? p.home_score : null, awayScore: hasScore(p) ? p.away_score : null,
      home: p.home, away: p.away, bonus: !!p.bonus, malus: !!p.malus, fan: !!p.fan, ht: !!p.ht, status: p.status,
      points: hasScore(p) ? predictionPoints(p, p, cfg) : null,
    }));
  const byMatchday = {};
  all('SELECT matchday, pts FROM user_md_scores WHERE user_id = ?', userId).forEach((r) => { byMatchday[r.matchday] = r.pts; });
  return {
    user: { id: row.userId, username: row.name, emoji: row.emoji, favTeam: (get('SELECT fav_team FROM users WHERE id = ?', userId) || {}).fav_team || null },
    row: { ...row, rank: board.rankOf(row.total), byMatchday }, recent, players: board.playerCount(),
    shared: viewer.id !== userId && leagues.shareLeague(viewer.id, userId),
  };
}

// Duel : comparaison de deux joueurs, journée par journée (points personnels)
function compare(aId, bId) {
  if (aId === bId) fail(400, 'Choisis un autre joueur pour le duel.');
  const ra = board.scoreRow(aId), rb = board.scoreRow(bId);
  if (!ra || !rb) fail(404, 'Joueur introuvable.');
  const md = (id) => new Map(all('SELECT matchday, pts FROM user_md_scores WHERE user_id = ?', id).map((r) => [r.matchday, r.pts]));
  const ma = md(aId), mb = md(bId);
  const days = cached('doneDays', 15000, () => all(`SELECT DISTINCT matchday AS n FROM matches WHERE status = 'finished' AND matchday IS NOT NULL ORDER BY matchday`).map((r) => r.n));
  let ca = 0, cb = 0;
  const wins = { a: 0, b: 0, draw: 0 };
  const series = days.map((n) => {
    const pa = ma.get(n) || 0, pb = mb.get(n) || 0;
    ca += pa; cb += pb;
    if (pa > pb) wins.a++; else if (pb > pa) wins.b++; else wins.draw++;
    return { n, a: pa, b: pb, cumA: ca, cumB: cb };
  });
  // Matchs pronostiqués par les deux : qui a pris le plus de points ?
  const cfg = getConfig();
  const common = all(
    `SELECT m.*, pa.home AS ah, pa.away AS aa, pa.bonus AS ab, pa.malus AS am, pa.fan AS af, pa.ht AS at, pb.home AS bh, pb.away AS ba, pb.bonus AS bb, pb.malus AS bm, pb.fan AS bf, pb.ht AS bt
     FROM predictions pa JOIN predictions pb ON pb.match_id = pa.match_id AND pb.user_id = ? JOIN matches m ON m.id = pa.match_id
     WHERE pa.user_id = ? AND m.status = 'finished' AND m.home_score IS NOT NULL ORDER BY m.kickoff DESC`, bId, aId);
  const h2h = { a: 0, b: 0, draw: 0, same: 0 };
  const last = [];
  for (const m of common) {
    const xa = predictionPoints({ home: m.ah, away: m.aa, bonus: m.ab, malus: m.am, fan: m.af, ht: m.at }, m, cfg);
    const xb = predictionPoints({ home: m.bh, away: m.ba, bonus: m.bb, malus: m.bm, fan: m.bf, ht: m.bt }, m, cfg);
    if (xa.pts > xb.pts) h2h.a++; else if (xb.pts > xa.pts) h2h.b++; else h2h.draw++;
    if (m.ah === m.bh && m.aa === m.ba) h2h.same++;
    if (last.length < 8) last.push({ matchId: m.id, matchday: m.matchday, homeId: m.home_id, awayId: m.away_id, homeScore: m.home_score, awayScore: m.away_score, a: { home: m.ah, away: m.aa, pts: xa.pts, kind: xa.kind }, b: { home: m.bh, away: m.ba, pts: xb.pts, kind: xb.kind } });
  }
  const withRank = (r) => ({ ...r, rank: board.rankOf(r.total) });
  return { a: withRank(ra), b: withRank(rb), series, matchdayWins: wins, matches: { ...h2h, total: common.length }, last, players: board.playerCount() };
}

// --- Paris de saison ----------------------------------------------------

const BET_KEYS = ['champion', 'second', 'third', 'flop', 'surprise'];
const seasonLocked = (cfg = getConfig()) => !!cfg.seasonLock && Date.parse(cfg.seasonLock) <= now();
function seasonResults() {
  const r = getSetting('season_results');
  return r && Array.isArray(r.standings) && r.standings.length ? r : null;
}
function provisionalResults() {
  const M = stats.build();
  const leaders = getSetting('leaders') || { scorers: [], assists: [] };
  const top = (arr) => { const mx = Math.max(0, ...arr.map((x) => x.value || 0)); return mx ? arr.filter((x) => x.value === mx).map((x) => x.name) : []; };
  return { standings: M.table.map((t) => t.id), scorers: top(leaders.scorers || []), assists: top(leaders.assists || []) };
}

function seasonView(user, leagueId = null) {
  const cfg = getConfig();
  const locked = seasonLocked(cfg);
  const results = seasonResults();
  const ref = results || provisionalResults();
  const regulars = (getSetting('top5_regulars') || []).map(Number);
  const league = leagueId ? leagues.mustBeMember(leagueId, user.id) : null;
  const members = league ? board.membersOf(league.id) : [];
  const ids = [...new Set([user.id, ...members.map((m) => m.id)])];
  const bets = new Map(allIn('SELECT user_id, data FROM season_bets WHERE user_id IN (??)', ids).map((r) => [r.user_id, parse(r.data) || {}]));
  const mine = bets.get(user.id) || {};
  const score = (b) => seasonPoints(b, ref, cfg.seasonPoints);
  const out = {
    lock: cfg.seasonLock, locked, closed: !!results, points: cfg.seasonPoints,
    regulars, leaders: getSetting('leaders') || { scorers: [], assists: [] },
    mine, myScore: score(mine),
    standings: ref.standings, refScorers: ref.scorers, refAssists: ref.assists,
    league: league ? { id: league.id, name: league.name } : null,
    all: null,
  };
  // Les paris des autres membres de la clique ne sont visibles qu'une fois les paris verrouillés
  if (locked) out.all = members.map((u) => ({ userId: u.id, name: u.username, emoji: u.emoji, bets: bets.get(u.id) || {}, score: score(bets.get(u.id) || {}) }));
  else out.filled = members.map((u) => ({ userId: u.id, name: u.username, emoji: u.emoji, done: Object.keys(bets.get(u.id) || {}).length > 0 }));
  return out;
}

function saveSeasonBets(user, body) {
  const cfg = getConfig();
  if (seasonLocked(cfg)) fail(409, 'Les paris de saison sont verrouillés.');
  const ids = new Set(teamList().map((t) => t.id));
  const regulars = new Set((getSetting('top5_regulars') || []).map(Number));
  const data = {};
  const team = (v) => { if (v == null || v === '') return null; const n = Number(v); if (!ids.has(n)) fail(400, 'Équipe inconnue.'); return n; };
  for (const k of BET_KEYS) data[k] = team(body[k]);
  const podium = [data.champion, data.second, data.third].filter((x) => x != null);
  if (new Set(podium).size !== podium.length) fail(400, 'Le podium doit contenir trois équipes différentes.');
  const rel = (Array.isArray(body.relegated) ? body.relegated : []).slice(0, 3).map(team);
  while (rel.length < 3) rel.push(null);
  const relSet = rel.filter((x) => x != null);
  if (new Set(relSet).size !== relSet.length) fail(400, 'Choisis trois relégables différents.');
  if (relSet.some((x) => podium.includes(x))) fail(400, 'Une équipe ne peut pas être sur le podium et relégable.');
  data.relegated = rel;
  if (data.flop != null && regulars.size && !regulars.has(data.flop)) fail(400, 'Le flop doit être un habitué du top 5.');
  if (data.surprise != null && regulars.has(data.surprise)) fail(400, 'La surprise ne peut pas être un habitué du top 5.');
  const text = (v) => { const s = String(v || '').trim().slice(0, 40); return s || null; };
  data.scorer = text(body.scorer);
  data.assist = text(body.assist);
  run(`INSERT INTO season_bets(user_id, data, updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    user.id, JSON.stringify(data), nowIso());
  return { ok: true, mine: data };
}

// Réponses les plus données par les joueurs (pour la clôture par l'admin)
function seasonAnswers() {
  const top = (k) => {
    const m = new Map();
    all(`SELECT json_extract(data, '$.${k}') AS v, COUNT(*) AS c FROM season_bets GROUP BY v ORDER BY c DESC LIMIT 40`).forEach((r) => { if (r.v) m.set(normName(r.v), r.v); });
    return [...m.values()];
  };
  return { scorers: top('scorer'), assists: top('assist') };
}

module.exports = {
  HttpError, fail, isStarted, hasScore, teamList, matchdayList, matchdayView, matchView, jokers, crowd,
  savePrediction, deletePrediction, halftimeChange, halftimeOpen, setFavTeam, autofill, coachPlays, ensureCoach, react, REACTIONS, useSpy, playerProfile, compare,
  seasonView, saveSeasonBets, seasonLocked, seasonResults, provisionalResults, seasonAnswers,
};
