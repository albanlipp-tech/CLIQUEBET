'use strict';
const express = require('express');
const crypto = require('crypto');
const { get, all, run, tx, getSetting, setSetting, getConfig, DEFAULTS } = require('./db');
const { now, nowIso } = require('./time');
const auth = require('./auth');
const game = require('./game');
const stats = require('./stats');
const details = require('./details');
const coach = require('./coach');
const notify = require('./notify');
const sync = require('./sync');
const board = require('./board');
const leagues = require('./leagues');
const scorer = require('./scorer');

const wagers = require('./wagers');
const clubs = require('./clubs');
const tvsync = require('./tvsync');
const awards = require('./awards');
const router = express.Router();
const { fail } = game;
const EMOJIS = ['⚽', '🦁', '🐺', '🦅', '🐯', '🦊', '🐻', '🐉', '🦈', '🐗', '🔥', '⚡', '👑', '🎯', '🧤', '🥅', '🍀', '💎', '🚀', '🎩', '🧠', '🥖', '🍕', '🌶️'];
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Enveloppe : erreurs métier -> JSON propre
const h = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e) {
    if (e instanceof game.HttpError) return res.status(e.status).json({ error: e.message });
    if (e && e.status === 503) return res.status(503).json({ error: e.message });
    console.error('[api]', req.method, req.path, e);
    if (!res.headersSent) res.status(500).json({ error: 'Oups, une erreur est survenue. Réessaie.' });
  }
};

// Protection CSRF : les écritures doivent venir de l'app (en-tête maison) — sauf l'API widget, authentifiée par jeton
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.path.startsWith('/widget/')) return next();
  if (req.get('x-requested-with') !== 'cliquebet') return res.status(400).json({ error: 'Requête refusée.' });
  next();
});

const cleanName = (s) => String(s || '').trim().replace(/\s+/g, ' ');
function checkUsername(name, exceptId) {
  if (!/^[\p{L}\p{N} _.'-]{2,20}$/u.test(name)) fail(400, 'Pseudo : 2 à 20 caractères (lettres, chiffres, espaces, . _ - \').');
  if (/^(le coach|coach cliquebet|cliquebet)$/i.test(name)) fail(409, 'Ce pseudo est réservé.');
  const ex = get('SELECT id FROM users WHERE username_lc = ?', name.toLowerCase());
  if (ex && ex.id !== exceptId) fail(409, 'Ce pseudo est déjà pris.');
}

// --- Public ---------------------------------------------------------------
router.get('/public', h(() => board.cached('public', 30000, () => ({
  players: board.playerCount(),
  leagues: get('SELECT COUNT(*) AS c FROM leagues').c,
}))));
router.get('/public/invite/:code', h((req) => {
  // Les codes ne se devinent pas à la chaîne
  if (!auth.rateLimit('inv:' + req.ip, 40)) fail(429, 'Trop d\'essais. Réessaie dans quelques minutes.');
  return leagues.invitePreview(req.params.code, req.query.by) || fail(404, 'Invitation introuvable.');
}));

const ADMINS = String(process.env.ADMIN_USERS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

router.post('/auth/register', h(async (req, res) => {
  if (!auth.rateLimit('reg:' + req.ip, 15)) fail(429, 'Trop de tentatives. Réessaie dans quelques minutes.');
  const username = cleanName(req.body.username);
  const password = String(req.body.password || '');
  checkUsername(username);
  if (password.length < 6 || password.length > 100) fail(400, 'Mot de passe : 6 caractères minimum.');
  const code = leagues.normCode(req.body.inviteCode);
  if (code && !leagues.invitePreview(code)) fail(404, 'Code d\'invitation inconnu. Vérifie-le auprès de ton pote.');
  const hash = await auth.hashPassword(password);
  const id = tx(() => {
    checkUsername(username);
    const first = !get(`SELECT 1 AS x FROM users WHERE pass_hash <> 'bot' LIMIT 1`);
    if (first && !getSetting('season_lock')) { const k = sync.nextKickoff(); if (k) setSetting('season_lock', k); }
    const emoji = EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
    const r = run('INSERT INTO users(username, username_lc, pass_hash, is_admin, emoji, created_at) VALUES(?,?,?,?,?,?)',
      username, username.toLowerCase(), hash, first || ADMINS.includes(username.toLowerCase()) ? 1 : 0, emoji, nowIso());
    const uid = Number(r.lastInsertRowid);
    run('INSERT OR IGNORE INTO user_scores(user_id) VALUES(?)', uid);
    return uid;
  });
  board.drop('players'); // le compteur de joueurs inclut tout de suite le nouvel inscrit (sinon « 41e sur 40 » pendant 15 s)
  auth.createSession(req, res, id);
  let joined = null;
  if (code) { try { joined = joinLeague({ id, username }, code, req.body.by); } catch (e) { if (!(e instanceof game.HttpError)) throw e; } }
  notify.notify(id, joined
    ? { title: `👋 Bienvenue dans ${joined.name} !`, body: 'Tes potes t\'attendent au tournant. Pose tes pronos avant le prochain coup d\'envoi : personne ne les voit avant.', url: '/' }
    : { title: '👋 Bienvenue sur Cliquebet !', body: 'Pose tes pronos avant chaque coup d\'envoi, crée ta clique et invite tes potes.', url: '/' });
  return { ok: true, joined };
}));

// Rejoindre une ligue : le créateur et le recruteur sont prévenus
function joinLeague(user, code, by) {
  const r = leagues.join(user, code, by);
  if (!r.already) {
    const msg = { title: `🎉 ${user.username} rejoint ${r.name}`, body: 'Une victime de plus dans la clique. Accueillez-la comme il se doit.', url: `/#/clique/${r.id}` };
    for (const uid of new Set([r.ownerId, r.inviter].filter((x) => x && x !== user.id))) notify.notify(uid, msg, 'league');
  }
  return { id: r.id, name: r.name, already: !!r.already };
}

router.post('/auth/login', h(async (req, res) => {
  const username = cleanName(req.body.username);
  // Trois compteurs : par couple adresse + pseudo, par compte (quelle que soit l'adresse) et par adresse
  if (!auth.rateLimit('login:' + req.ip + ':' + username.toLowerCase()) || !auth.rateLimit('login-u:' + username.toLowerCase(), 30) || !auth.rateLimit('login-ip:' + req.ip, 60)) fail(429, 'Trop de tentatives. Réessaie dans quelques minutes.');
  const u = get('SELECT * FROM users WHERE username_lc = ?', username.toLowerCase());
  if (!u || !(await auth.verifyPassword(String(req.body.password || ''), u.pass_hash))) fail(401, 'Pseudo ou mot de passe incorrect.');
  auth.createSession(req, res, u.id);
  return { ok: true };
}));

router.post('/auth/logout', h((req, res) => { auth.destroySession(req, res); return { ok: true }; }));

// --- API widget (jeton personnel) : pronostiquer en vue rapide ------------
function widgetUser(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
  const token = m ? m[1] : String(req.query.token || '');
  if (!token) fail(401, 'Jeton manquant.');
  const row = get('SELECT u.id, u.username, u.emoji FROM widget_tokens w JOIN users u ON u.id = w.user_id WHERE w.token_hash = ?', sha(token));
  if (!row) fail(401, 'Jeton invalide.');
  return row;
}
function widgetPayload(user) {
  const t = nowIso();
  const cfg = getConfig();
  const ms = all(`SELECT * FROM matches WHERE status = 'scheduled' AND kickoff > ? ORDER BY kickoff, id LIMIT 6`, t);
  const me = board.scoreRow(user.id);
  return {
    league: 'Cliquebet', player: user.username, rank: me ? board.rankOf(me.total) : null, points: me ? me.total : 0, players: board.playerCount(),
    serverTime: t,
    matches: ms.map((m) => {
      const p = get('SELECT home, away, bonus, malus FROM predictions WHERE user_id = ? AND match_id = ?', user.id, m.id);
      const tn = (id) => get('SELECT name, abbr, color FROM teams WHERE id = ?', id);
      return {
        id: m.id, matchday: m.matchday, kickoff: m.kickoff, home: tn(m.home_id), away: tn(m.away_id),
        odds: m.odds_home ? { home: m.odds_home, draw: m.odds_draw, away: m.odds_away } : null,
        prediction: p ? { home: p.home, away: p.away, bonus: !!p.bonus, malus: !!p.malus } : null,
      };
    }),
  };
}
router.get('/widget/next', h((req) => widgetPayload(widgetUser(req))));
router.post('/widget/predict', h((req) => {
  const user = widgetUser(req);
  game.savePrediction(user, Number(req.body.matchId), { home: req.body.home, away: req.body.away });
  return widgetPayload(user);
}));

// --- Authentifié ----------------------------------------------------------
router.use(auth.requireAuth);
const lg = (req) => (req.query.league && req.query.league !== 'global' ? Number(req.query.league) : null);

router.get('/state', h((req) => {
  awards.touch(req.user.id);
  const cfg = getConfig();
  const md = game.matchdayList(req.user.id);
  const me = board.scoreRow(req.user.id);
  const u = get('SELECT prefs FROM users WHERE id = ?', req.user.id);
  return {
    user: { ...req.user, prefs: notify.prefsOf(u && u.prefs) },
    config: cfg,
    leagues: leagues.listFor(req.user.id),
    global: { players: board.playerCount(), rank: me ? board.rankOf(me.total) : null, total: me ? me.total : 0 },
    teams: game.teamList(),
    matchdays: md.list,
    currentMatchday: md.current,
    unread: get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0', req.user.id).c,
    vapidPublicKey: notify.publicKey(),
    notifTypes: notify.TYPES,
    wagerInbox: wagers.inbox(req.user.id),
    stakes: wagers.STAKES,
    photos: require('./photos').visibleTo(req.user.id),
    fanPacks: clubs.packs(),
    derbyNames: clubs.derbyNames(),
    emojis: EMOJIS,
    seasonLocked: game.seasonLocked(cfg),
    seasonBetsDone: !!get('SELECT 1 AS x FROM season_bets WHERE user_id = ?', req.user.id),
    coach: coach.status(req.user),
    serverTime: nowIso(),
  };
}));

// La journée vue par le joueur, avec ses paris de potes en cours sur ces matchs
const mdv = (user, n, league) => { const v = game.matchdayView(user, n, league); if (v && v.league) v.myWagers = wagers.mine(user.id, v.league.id, n); return v; };
router.get('/matchday/:n', h((req) => mdv(req.user, Number(req.params.n), lg(req))));
router.put('/predictions/:matchId/halftime', h((req) => game.halftimeChange(req.user, Number(req.params.matchId), req.body || {})));
router.put('/predictions/:matchId', h((req) => game.savePrediction(req.user, Number(req.params.matchId), req.body || {})));
router.delete('/predictions/:matchId', h((req) => game.deletePrediction(req.user, Number(req.params.matchId))));
router.post('/matchday/:n/autofill', h((req) => {
  const filled = game.autofill(req.user, Number(req.params.n));
  return { filled, ...mdv(req.user, Number(req.params.n), Number((req.body || {}).league) || null) };
}));
router.post('/spy', h((req) => {
  game.useSpy(req.user, Number(req.body.targetId), Number(req.body.matchday));
  return mdv(req.user, Number(req.body.matchday), Number(req.body.league) || null);
}));

router.get('/leaderboard', h((req) => board.leaderboard(req.user, { league: lg(req), matchday: req.query.matchday ? Number(req.query.matchday) : null, page: req.query.page }) || fail(404, 'Clique introuvable.')));
router.get('/recap/:n', h((req) => board.recap(req.user, Number(req.params.n), lg(req)) || fail(404, 'Journée inconnue.')));
router.get('/players/:id', h((req) => game.playerProfile(req.user, Number(req.params.id))));
router.get('/compare', h((req) => game.compare(Number(req.query.a) || req.user.id, Number(req.query.b))));

router.get('/season', h((req) => game.seasonView(req.user, lg(req))));
router.put('/season/bets', h((req) => game.saveSeasonBets(req.user, req.body || {})));

// Cliques privées
router.post('/leagues', h((req) => leagues.create(req.user, req.body || {})));
router.post('/leagues/join', h((req) => {
  if (!auth.rateLimit('join:' + req.user.id, 12) || !auth.rateLimit('join-ip:' + req.ip, 40)) fail(429, 'Trop d\'essais de code. Réessaie dans quelques minutes.');
  return joinLeague(req.user, req.body.code, req.body.by);
}));
router.get('/leagues/:id', h((req) => leagues.detail(req.user, Number(req.params.id))));
router.get('/leagues/:id/feed', h((req) => require('./feed').feed(req.user, Number(req.params.id))));
router.put('/leagues/:id', h((req) => leagues.update(req.user, Number(req.params.id), req.body || {})));
router.put('/leagues/:id/members/:uid', h((req) => leagues.updateMember(req.user, Number(req.params.id), Number(req.params.uid), req.body || {})));
router.get('/leagues/:id/duels', h((req) => require('./duels').view(leagues.mustBeMember(Number(req.params.id), req.user.id), req.user.id)));
router.get('/leagues/:id/wagers', h((req) => wagers.view(req.user, Number(req.params.id))));
router.post('/leagues/:id/wagers', h((req) => wagers.create(req.user, Number(req.params.id), req.body || {})));
router.put('/leagues/:id/wagers/:wid', h((req) => wagers.act(req.user, Number(req.params.id), Number(req.params.wid), String((req.body || {}).action || ''))));
router.put('/leagues/:id/reactions', h((req) => game.react(req.user, Number(req.params.id), Number(req.body.matchId), Number(req.body.targetId), req.body.emoji)));
router.post('/leagues/:id/gazette/:md', h(async (req) => coach.gazette(req.user, Number(req.params.id), Number(req.params.md), {
  // Chaque Gazette est un appel au modèle : quota par joueur et budget quotidien pour toute l'app
  allow: () => auth.rateLimit('gz:' + req.user.id, Number(process.env.GAZETTE_PER_USER) || 6, 24 * 3600e3) && auth.rateLimit('gz:*', Number(process.env.GAZETTE_DAILY_MAX) || 3000, 24 * 3600e3),
})));
router.get('/leagues/:id/gazette/:md', h((req) => {
  leagues.mustBeMember(Number(req.params.id), req.user.id);
  return { text: (get('SELECT text FROM gazettes WHERE league_id = ? AND matchday = ?', Number(req.params.id), Number(req.params.md)) || {}).text || null, enabled: coach.enabled() };
}));
router.delete('/leagues/:id/members/:uid', h((req) => leagues.removeMember(req.user, Number(req.params.id), Number(req.params.uid))));

// Données d'aide à la décision
router.get('/stats/league', h(() => stats.leagueView()));
router.get('/stats/team/:id', h((req) => stats.teamSheet(Number(req.params.id)) || fail(404, 'Équipe introuvable.')));
router.get('/stats/match/:id', h((req) => stats.matchPreview(Number(req.params.id), getConfig()) || fail(404, 'Match introuvable.')));
router.get('/match/:id/details', h(async (req) => {
  const m = get('SELECT * FROM matches WHERE id = ?', Number(req.params.id));
  if (!m) fail(404, 'Match introuvable.');
  const d = await details.matchDetails(m.id);
  const cfg = getConfig();
  const tn = (id) => get('SELECT name FROM teams WHERE id = ?', id).name;
  // Synchro télé : le match tel que la télé du joueur le montre en ce moment
  const tv = tvsync.viewAt(m, d, req.user.tvDelay);
  const real = tvsync.periodsOf(m, d);
  const tvs = { delay: req.user.tvDelay || 0, max: tvsync.MAX_DELAY, active: !!tv, half: m.status === 'live' ? (real.k2 ? 2 : 1) : null, exact: real.exact, paused: m.status === 'live' && m.clock === 'MT' };
  const watch = tvsync.watchers(req.user, m);
  if (tv) return {
    matchId: m.id, kickoff: m.kickoff, status: 'live', clock: tv.clock, venue: (d && d.venue) || m.venue || null,
    broadcaster: m.broadcaster || cfg.defaultBroadcaster || null, tv: require('./broadcasters').of(m.broadcaster || cfg.defaultBroadcaster), weather: null,
    attendance: d ? d.attendance : null, referee: d ? d.referee : null, lineups: d ? d.lineups : null,
    events: tv.events, stats: null, feed: tv.feed, momentum: tv.momentum, phase: tv.phase, ht: tv.ht, added: tv.added,
    homeScore: tv.homeScore, awayScore: tv.awayScore, highlights: null, highlightsSearch: null, sync: tvs, watch,
  };
  return {
    sync: tvs, watch,
    matchId: m.id, kickoff: m.kickoff, status: m.status, clock: m.clock,
    venue: (d && d.venue) || m.venue || null,
    broadcaster: m.broadcaster || cfg.defaultBroadcaster || null,
    tv: require('./broadcasters').of(m.broadcaster || cfg.defaultBroadcaster),
    weather: require('./weather').of(m.id),
    attendance: d ? d.attendance : null, referee: d ? d.referee : null,
    lineups: d ? d.lineups : null, events: d ? d.events : [],
    stats: (d && d.stats) || (m.stats ? JSON.parse(m.stats) : null),
    feed: d && d.feed ? d.feed : [], momentum: (d && d.momentum) || null, phase: (d && d.phase) || null, ht: (d && d.ht) || null, added: (d && d.added) || null,
    homeScore: board.hasScore(m) ? m.home_score : null, awayScore: board.hasScore(m) ? m.away_score : null,
    highlights: m.highlights_url || null,
    highlightsSearch: m.status === 'finished'
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(`résumé ${tn(m.home_id)} ${tn(m.away_id)} Ligue 1`)}` : null,
  };
}));

// Stats de journée, médailles et statut
router.get('/daystats/:n', h((req) => awards.dayStats(req.user, Number(req.params.n)) || fail(404, 'Journée inconnue.')));
// `peek` : consulter sans marquer les nouveaux paliers comme vus (la fête des médailles se fait à l'ouverture de l'app)
router.get('/awards', h((req) => awards.showcase(req.user.id, { mark: !req.query.peek })));
router.get('/awards/of/:id', h((req) => {
  const id = Number(req.params.id);
  if (id !== req.user.id && !get('SELECT 1 AS x FROM league_members a JOIN league_members b ON b.league_id = a.league_id WHERE a.user_id = ? AND b.user_id = ? LIMIT 1', req.user.id, id)) fail(404, 'Joueur introuvable.');
  return awards.brief(id);
}));

// Synchro télé (anti-spoiler) et « je regarde le match »
router.put('/tvsync', h((req) => ({ delay: tvsync.setDelay(req.user.id, (req.body || {}).delay) })));
const said = (fn) => { try { return fn(); } catch (e) { if (e.status === 400 || e.status === 404) fail(e.status, e.message); throw e; } };
router.post('/match/:id/tvsync', h((req) => said(() => tvsync.syncFromClock(req.user, Number(req.params.id), req.body || {}))));
router.post('/match/:id/watch', h((req) => said(() => tvsync.watch(req.user, Number(req.params.id), (req.body || {}).mode))));
router.delete('/match/:id/watch', h((req) => tvsync.unwatch(req.user, Number(req.params.id))));

// Coach IA (réponse en streaming)
router.get('/coach/status', h((req) => coach.status(req.user)));
router.post('/coach', async (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  const send = (ev) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`); };
  if (!auth.rateLimit('coach:*', Number(process.env.COACH_DAILY_MAX) || 30000, 24 * 3600e3)) { send({ type: 'error', message: 'Le coach a beaucoup parlé aujourd\'hui. Il revient demain.' }); return res.end(); }
  try { await coach.ask(req.user, req.body || {}, send); } catch (e) { console.error('[coach]', e); send({ type: 'error', message: 'Le coach est indisponible pour le moment.' }); }
  res.end();
});

// Notifications
router.get('/notifications', h((req) => ({ items: all('SELECT id, title, body, url, created_at AS createdAt, read FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50', req.user.id) })));
router.post('/notifications/read', h((req) => { run('UPDATE notifications SET read = 1 WHERE user_id = ?', req.user.id); return { ok: true }; }));
router.post('/push/subscribe', h((req) => {
  const s = req.body || {};
  if (!/^https:\/\//.test(String(s.endpoint || '')) || !s.keys || !s.keys.p256dh || !s.keys.auth) fail(400, 'Abonnement invalide.');
  // Seuls les vrais services de notification des navigateurs sont acceptés (jamais une adresse interne ou arbitraire)
  let host = '';
  try { host = new URL(String(s.endpoint)).hostname.toLowerCase(); } catch { fail(400, 'Abonnement invalide.'); }
  if (!notify.PUSH_HOSTS.some((re) => re.test(host))) fail(400, 'Service de notification non reconnu.');
  run(`INSERT INTO push_subs(endpoint, user_id, p256dh, auth, created_at) VALUES(?,?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    String(s.endpoint).slice(0, 1000), req.user.id, String(s.keys.p256dh).slice(0, 300), String(s.keys.auth).slice(0, 300), nowIso());
  // 5 appareils par joueur : au-delà, les plus anciens sont oubliés
  run('DELETE FROM push_subs WHERE user_id = ? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE user_id = ? ORDER BY created_at DESC LIMIT 5)', req.user.id, req.user.id);
  return { ok: true };
}));
router.post('/push/unsubscribe', h((req) => { run('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?', String((req.body || {}).endpoint || ''), req.user.id); return { ok: true }; }));
router.post('/push/test', h((req) => { if (!auth.rateLimit('pt:' + req.user.id, 5)) fail(429, 'Doucement sur les tests.'); notify.notify(req.user.id, { title: '🔔 Notifications activées', body: 'Rappels avant les matchs, buts, points marqués et bilan de journée : tu choisis ce que tu reçois dans ton profil.', url: '/' }); return { ok: true }; }));

// Profil
router.put('/profile', h(async (req) => {
  const b = req.body || {};
  if (b.prefs && typeof b.prefs === 'object') {
    const p = {};
    for (const k of Object.keys(notify.TYPES)) p[k] = b.prefs[k] !== false;
    run('UPDATE users SET prefs = ? WHERE id = ?', JSON.stringify(p), req.user.id);
  }
  if (b.favTeam !== undefined) game.setFavTeam(req.user, b.favTeam);
  if (b.username !== undefined) {
    const name = cleanName(b.username);
    checkUsername(name, req.user.id);
    run('UPDATE users SET username = ?, username_lc = ? WHERE id = ?', name, name.toLowerCase(), req.user.id);
  }
  if (b.emoji !== undefined) {
    if (!EMOJIS.includes(b.emoji)) fail(400, 'Avatar inconnu.');
    run('UPDATE users SET emoji = ? WHERE id = ?', b.emoji, req.user.id);
  }
  if (b.newPassword !== undefined) {
    if (!auth.rateLimit('pw:' + req.user.id, 8)) fail(429, 'Trop de tentatives. Réessaie dans quelques minutes.');
    const u = get('SELECT pass_hash FROM users WHERE id = ?', req.user.id);
    if (!(await auth.verifyPassword(String(b.currentPassword || ''), u.pass_hash))) fail(403, 'Mot de passe actuel incorrect.');
    if (String(b.newPassword).length < 6) fail(400, 'Nouveau mot de passe : 6 caractères minimum.');
    run('UPDATE users SET pass_hash = ? WHERE id = ?', await auth.hashPassword(b.newPassword), req.user.id);
    auth.revokeOthers(req, req.user.id);
  }
  return { ok: true };
}));
// Photo de profil : envoyée déjà recadrée par l'app, vérifiée et nettoyée ici
router.put('/profile/photo', h((req) => {
  if (!auth.rateLimit('photo:' + req.user.id, 10, 3600e3)) fail(429, 'Tu changes de tête trop souvent. Réessaie plus tard.');
  try { return { ok: true, photo: require('./photos').save(req.user.id, (req.body || {}).image) }; } catch (e) { if (e.status === 400) fail(400, e.message); throw e; }
}));
router.delete('/profile/photo', h((req) => { require('./photos').remove(req.user.id); return { ok: true }; }));
// Suppression du compte par le joueur lui-même (ses cliques sont transmises ou supprimées)
router.delete('/profile', h(async (req, res) => {
  if (!auth.rateLimit('pw:' + req.user.id, 8)) fail(429, 'Trop de tentatives. Réessaie dans quelques minutes.');
  const u = get('SELECT pass_hash FROM users WHERE id = ?', req.user.id);
  if (!(await auth.verifyPassword(String((req.body || {}).password || ''), u.pass_hash))) fail(403, 'Mot de passe incorrect.');
  removeUser(req.user.id);
  auth.destroySession(req, res);
  return { ok: true };
}));
function removeUser(id) {
  require('./photos').remove(id);
  for (const l of leagues.listFor(id)) leagues.removeMember({ id }, l.id, id);
  tx(() => {
    for (const p of all('SELECT match_id, home, away FROM predictions WHERE user_id = ?', id)) run('UPDATE pred_counts SET n = MAX(0, n - 1) WHERE match_id = ? AND home = ? AND away = ?', p.match_id, p.home, p.away);
    run('DELETE FROM users WHERE id = ?', id);
  });
  board.flush();
}
router.post('/widget-token', h((req) => {
  const token = crypto.randomBytes(24).toString('base64url');
  run(`INSERT INTO widget_tokens(token_hash, user_id, created_at) VALUES(?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at`, sha(token), req.user.id, nowIso());
  return { token };
}));
router.delete('/widget-token', h((req) => { run('DELETE FROM widget_tokens WHERE user_id = ?', req.user.id); return { ok: true }; }));

// --- Admin de la plateforme ----------------------------------------------
const admin = express.Router();
admin.use(auth.requireAdmin);

admin.get('/overview', h(() => ({
  settings: { ...getConfig(), top5Regulars: getSetting('top5_regulars') || [] },
  lastSync: getSetting('last_sync'),
  counts: {
    users: board.playerCount(), leagues: get('SELECT COUNT(*) AS c FROM leagues').c,
    predictions: get('SELECT COALESCE(SUM(n), 0) AS c FROM pred_counts').c, pushDevices: get('SELECT COUNT(*) AS c FROM push_subs').c, pushQueue: notify.pending(),
  },
  seasonResults: getSetting('season_results'),
  answers: game.seasonAnswers(),
  provisional: game.provisionalResults(),
  coachEnabled: coach.enabled(),
})));

admin.put('/settings', h((req) => tx(() => { // une seule transaction : un champ refusé annule tout l'enregistrement
  const b = req.body || {};
  // Un champ vide (null, '' ou espaces) n'est pas un zéro : on le refuse au lieu de l'enregistrer à 0
  const num = (v, min, max, label) => { if (v === null || (typeof v === 'string' && !v.trim())) fail(400, `${label} : valeur manquante.`); const n = Number(v); if (!Number.isFinite(n) || n < min || n > max) fail(400, `${label} : valeur entre ${min} et ${max}.`); return n; };
  if (b.defaultBroadcaster !== undefined) setSetting('default_broadcaster', String(b.defaultBroadcaster).trim().slice(0, 40));
  if (b.fanBonus !== undefined) setSetting('fan_bonus', Math.round(num(b.fanBonus, 0, 10, 'Bonus supporter')));
  if (b.derbyStake !== undefined) setSetting('derby_stake', Math.round(num(b.derbyStake, 0, 10, 'Enjeu du derby')));
  if (b.upsetOdds !== undefined) setSetting('upset_odds', num(b.upsetOdds, 1.5, 30, 'Seuil de cote'));
  if (b.daringOdds !== undefined) { const v = num(b.daringOdds, 0, 30, 'Prime d\'audace'); if (v && v < 1.5) fail(400, 'Prime d\'audace : une cote d\'au moins 1,5, ou 0 pour la désactiver.'); setSetting('daring_odds', v); }
  if (b.daringOdds2 !== undefined) { const v = num(b.daringOdds2, 0, 50, 'Prime d\'audace doublée'); if (v && v < 1.5) fail(400, 'Prime d\'audace doublée : une cote d\'au moins 1,5, ou 0 pour la désactiver.'); setSetting('daring_odds2', v); }
  if (b.wildGoals !== undefined) setSetting('wild_goals', Math.round(num(b.wildGoals, 0, 12, 'Score fou')));
  if (b.bonusPerMatchday !== undefined) setSetting('bonus_per_matchday', Math.round(num(b.bonusPerMatchday, 0, 9, 'Bonus par journée')));
  if (b.malusPerMatchday !== undefined) setSetting('malus_per_matchday', Math.round(num(b.malusPerMatchday, 0, 9, 'Malus par journée')));
  if (b.halftimeChange !== undefined) setSetting('halftime_change', Math.round(num(b.halftimeChange, 0, 1, 'Coaching de mi-temps')));
  if (b.malusPenalty !== undefined) setSetting('malus_penalty', Math.round(num(b.malusPenalty, 0, 10, 'Pénalité du malus')));
  if (b.spiesPerSeason !== undefined) setSetting('spies_per_season', Math.round(num(b.spiesPerSeason, 0, 20, 'Espionnages')));
  if (b.coachDailyLimit !== undefined) setSetting('coach_daily_limit', Math.round(num(b.coachDailyLimit, 0, 500, 'Limite du coach')));
  if (b.maxLeagueSize !== undefined) setSetting('max_league_size', Math.round(num(b.maxLeagueSize, 2, 200, 'Taille des cliques')));
  if (b.maxLeaguesPerUser !== undefined) setSetting('max_leagues_per_user', Math.round(num(b.maxLeaguesPerUser, 1, 50, 'Cliques par joueur')));
  if (b.seasonLock !== undefined) {
    if (b.seasonLock === null || b.seasonLock === '') setSetting('season_lock', null);
    else { const t = Date.parse(b.seasonLock); if (Number.isNaN(t)) fail(400, 'Date limite invalide.'); setSetting('season_lock', new Date(t).toISOString()); }
  }
  if (b.seasonPoints && typeof b.seasonPoints === 'object') {
    const sp = { ...DEFAULTS.season_points, ...(getSetting('season_points') || {}) };
    for (const k of Object.keys(DEFAULTS.season_points)) if (b.seasonPoints[k] !== undefined) sp[k] = Math.round(num(b.seasonPoints[k], 0, 50, 'Points de saison'));
    setSetting('season_points', sp);
  }
  if (Array.isArray(b.top5Regulars)) {
    const ids = new Set(game.teamList().map((t) => t.id));
    setSetting('top5_regulars', b.top5Regulars.map(Number).filter((x) => ids.has(x)));
  }
  board.flush();
  return { ok: true };
})));

admin.post('/sync', h(async () => sync.syncSeason()));
admin.post('/rebuild', h(async () => { const r = await scorer.rebuild(); board.flush(); return r; }));

admin.get('/matches/:matchday', h((req) => ({ matches: all('SELECT * FROM matches WHERE matchday = ? ORDER BY kickoff, id', Number(req.params.matchday)) })));
admin.put('/matches/:id', h(async (req) => {
  const m = get('SELECT * FROM matches WHERE id = ?', Number(req.params.id));
  if (!m) fail(404, 'Match introuvable.');
  const b = req.body || {};
  if (b.auto) { // rendre la main à la synchronisation automatique
    run('UPDATE matches SET manual = 0 WHERE id = ?', m.id);
    return { ok: true };
  }
  const set = [], vals = [];
  const put = (col, v) => { set.push(`${col} = ?`); vals.push(v); };
  const intOrNull = (v) => (v === null || v === '' || v === undefined ? null : Math.max(0, Math.min(30, Math.round(Number(v)))));
  const odd = (v) => { if (v === null || v === '' || v === undefined) return null; const n = Number(String(v).replace(',', '.')); if (!Number.isFinite(n) || n < 1.01 || n > 200) fail(400, 'Cote invalide.'); return Math.round(n * 100) / 100; };
  let manual = false;
  if (b.status !== undefined) { if (!['scheduled', 'live', 'finished', 'postponed', 'cancelled'].includes(b.status)) fail(400, 'Statut invalide.'); put('status', b.status); manual = true; }
  if (b.homeScore !== undefined) { put('home_score', intOrNull(b.homeScore)); manual = true; }
  if (b.awayScore !== undefined) { put('away_score', intOrNull(b.awayScore)); manual = true; }
  if (b.clock !== undefined) put('clock', String(b.clock || '').trim().slice(0, 12) || null);
  if (b.kickoff !== undefined) { const t = Date.parse(b.kickoff); if (Number.isNaN(t)) fail(400, 'Date invalide.'); put('kickoff', new Date(t).toISOString()); manual = true; }
  if (b.matchday !== undefined) put('matchday', Math.max(1, Math.min(60, Math.round(Number(b.matchday)))));
  if (b.oddsHome !== undefined) put('odds_home', odd(b.oddsHome));
  if (b.oddsDraw !== undefined) put('odds_draw', odd(b.oddsDraw));
  if (b.oddsAway !== undefined) put('odds_away', odd(b.oddsAway));
  if (b.broadcaster !== undefined) put('broadcaster', String(b.broadcaster).trim().slice(0, 40) || null);
  if (b.highlights !== undefined) {
    const u = String(b.highlights || '').trim();
    if (u && !/^https:\/\/[^\s]+$/.test(u)) fail(400, 'Lien de résumé invalide (https://…).');
    put('highlights_url', u || null); put('highlights_manual', u ? 1 : 0);
  }
  if (manual) put('manual', 1);
  if (!set.length) return { ok: true };
  put('updated_at', nowIso());
  run(`UPDATE matches SET ${set.join(', ')} WHERE id = ?`, ...vals, m.id);
  const after = get('SELECT * FROM matches WHERE id = ?', m.id);
  if (after.status === 'live' && after.home_score != null && ((m.home_score || 0) !== after.home_score || (m.away_score || 0) !== after.away_score)) {
    run('INSERT INTO score_events(match_id, home_score, away_score, prev_home, prev_away, clock, created_at) VALUES(?,?,?,?,?,?,?)',
      m.id, after.home_score, after.away_score, m.home_score || 0, m.away_score || 0, after.clock, nowIso());
  }
  // Les points sont (re)calculés tout de suite ; les notifications partent au prochain passage du planificateur
  await scorer.run();
  board.flush();
  return { ok: true, match: get('SELECT * FROM matches WHERE id = ?', m.id) };
}));

admin.get('/users', h((req) => {
  const q = cleanName(req.query.q).toLowerCase();
  if (q.length < 2) return { users: [] };
  return { users: all(`SELECT id, username, emoji, is_admin AS isAdmin, created_at AS createdAt FROM users WHERE username_lc >= ? AND username_lc < ? ORDER BY username_lc LIMIT 20`, q, q + '\uffff') };
}));
// Modération : retirer une photo de profil
admin.delete('/users/:id/photo', h((req) => { require('./photos').remove(Number(req.params.id)); return { ok: true }; }));
admin.post('/users/:id/reset-password', h(async (req) => {
  const id = Number(req.params.id);
  if (!get('SELECT 1 AS x FROM users WHERE id = ?', id)) fail(404, 'Joueur introuvable.');
  const temp = auth.randomCode(8);
  run('UPDATE users SET pass_hash = ? WHERE id = ?', await auth.hashPassword(temp), id);
  run('DELETE FROM sessions WHERE user_id = ?', id);
  return { ok: true, password: temp };
}));
admin.put('/users/:id', h((req) => {
  const id = Number(req.params.id);
  if (id === req.user.id) fail(400, 'Tu ne peux pas modifier ton propre rôle.');
  run('UPDATE users SET is_admin = ? WHERE id = ?', req.body.isAdmin ? 1 : 0, id);
  return { ok: true };
}));
admin.delete('/users/:id', h((req) => {
  const id = Number(req.params.id);
  if (id === req.user.id) fail(400, 'Tu ne peux pas supprimer ton propre compte ici.');
  if (!get('SELECT 1 AS x FROM users WHERE id = ?', id)) fail(404, 'Joueur introuvable.');
  removeUser(id);
  return { ok: true };
}));

// Clôture de la saison : classement final + meilleurs buteur/passeur -> points des paris de saison
admin.post('/season/close', h(async (req) => {
  const b = req.body || {};
  const ids = game.teamList().map((t) => t.id);
  const st = (Array.isArray(b.standings) ? b.standings : []).map(Number);
  if (st.length !== ids.length || new Set(st).size !== ids.length || st.some((x) => !ids.includes(x))) fail(400, 'Le classement final doit contenir chaque équipe une fois.');
  const names = (a) => (Array.isArray(a) ? a : []).map((s) => String(s).trim().slice(0, 40)).filter(Boolean).slice(0, 10);
  const results = { standings: st, scorers: names(b.scorers), assists: names(b.assists), closed_at: nowIso() };
  setSetting('season_results', results);
  await scorer.applySeason(results);
  board.flush();
  return { ok: true };
}));
admin.delete('/season/close', h(async () => { setSetting('season_results', null); await scorer.applySeason(null); board.flush(); return { ok: true }; }));

// Joueurs de Ligue 1 : annuaire, fiches scout, effectifs, état de forme, valeurs (routes /l1/… et /admin/l1/…)
require('./players').mount(router, admin, h);
router.use('/admin', admin);
router.use((req, res) => res.status(404).json({ error: 'Introuvable.' }));

module.exports = router;
