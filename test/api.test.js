'use strict';
// Tests de bout en bout sur l'API, avec la vraie saison en données figées (aucun appel réseau).
process.env.DB_FILE = ':memory:';
process.env.SYNC = 'off';
process.env.PUSH = 'off';
process.env.DETAILS = 'off';
process.env.HIGHLIGHTS = 'off';
process.env.FAKE_NOW = '2026-12-23T12:00:00Z';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setNow } = require('../server/time');
const sync = require('../server/sync');
const notify = require('../server/notify');
const scorer = require('../server/scorer');
const board = require('../server/board');
const { get, all, run } = require('../server/db');
const app = require('../server/index');

sync.upsertEvents(require('./fixtures/season-2026.json'));

let base;
const server = app.listen(0);
test.before(async () => {
  await new Promise((r) => { if (server.listening) r(); else server.once('listening', r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
  await scorer.run(); // l'historique de la saison est noté (aucun prono : rien à distribuer)
});
test.after(() => server.close());

function client() {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-requested-with': 'cliquebet', cookie, ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}
const A = client(), B = client(), C = client(), D = client();
const ALICE = 1, DAVID = 2, BOB = 3, CHLOE = 4; // ordre d'inscription
let J15, m1, m2, m3, L, code;
const at = (iso) => { setNow(iso); board.flush(); };
const totals = (rows) => Object.fromEntries(rows.map((r) => [r.name, r.total]));

test('le calendrier complet est chargé : 34 journées de 9 matchs', () => {
  const rows = all('SELECT matchday, COUNT(*) AS c FROM matches GROUP BY matchday');
  assert.equal(rows.length, 34);
  assert.ok(rows.every((r) => r.c === 9));
});

test('inscription libre : tout le monde entre dans la compétition globale', async () => {
  assert.equal((await A('POST', '/auth/register', { username: 'Alice', password: 'secret1' })).status, 200);
  const st = (await A('GET', '/state')).body;
  assert.equal(st.user.isAdmin, true, 'le premier inscrit administre la plateforme');
  assert.equal(st.matchdays.length, 34);
  assert.equal(st.currentMatchday, 15);
  assert.deepEqual(st.leagues, []);
  assert.equal(st.global.players, 1);
  assert.equal((await D('POST', '/auth/register', { username: 'David', password: 'secret1' })).status, 200);
  const std = (await D('GET', '/state')).body;
  assert.equal(std.user.isAdmin, false);
  assert.equal(std.global.players, 2, 'le compteur de joueurs inclut tout de suite le nouvel inscrit (pas de « 2e sur 1 »)');
  assert.equal((await D('POST', '/auth/register', { username: 'alice', password: 'secret1' })).status, 409, 'pseudo déjà pris');
  assert.equal((await D('POST', '/auth/register', { username: 'Zed', password: 'secret1', inviteCode: 'NOPE99' })).status, 404, 'code inconnu');
});

test('clique privée : création, invitation par lien, limites', async () => {
  const made = await A('POST', '/leagues', { name: 'Les Potes', prize: 'Un maillot' });
  assert.equal(made.status, 200);
  L = made.body.id; code = made.body.code;
  assert.match(code, /^[A-Z0-9]{6}$/);
  const anon = client();
  const pv = await anon('GET', `/public/invite/${code.toLowerCase()}?by=1`);
  assert.deepEqual([pv.body.name, pv.body.inviter, pv.body.size], ['Les Potes', 'Alice', 1], 'la page d\'invitation annonce la clique et qui invite');
  // Bob s'inscrit directement avec le lien d'Alice ; Chloé s'inscrit puis saisit le code
  const reg = await B('POST', '/auth/register', { username: 'Bob', password: 'secret1', inviteCode: code, by: 1 });
  assert.equal(reg.body.joined.name, 'Les Potes');
  await C('POST', '/auth/register', { username: 'Chloé', password: 'secret1' });
  assert.equal((await C('POST', '/leagues/join', { code: 'XXXXXX' })).status, 404);
  assert.equal((await C('POST', '/leagues/join', { code, by: BOB })).status, 200);
  assert.equal((await C('POST', '/leagues/join', { code })).body.already, true);
  const d = (await A('GET', `/leagues/${L}`)).body;
  assert.equal(d.members.length, 3);
  assert.equal(d.members.find((m) => m.id === ALICE).recruits, 1);
  assert.equal(d.members.find((m) => m.id === BOB).recruits, 1);
  assert.equal(get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = 1 AND title LIKE ?', '%rejoint%').c, 2, 'la créatrice est prévenue des arrivées');
  assert.equal((await D('GET', `/leagues/${L}`)).status, 404, 'une clique n\'est visible que de ses membres');
  assert.equal((await B('PUT', `/leagues/${L}`, { name: 'Hack' })).status, 403);
  assert.equal((await A('PUT', `/leagues/${L}`, { potLink: 'javascript:alert(1)' })).status, 400);
});

test('cagnotte : part par joueur, choix du lot, suivi des paiements (aucun argent ne transite par l\'app)', async () => {
  let d = (await A('PUT', `/leagues/${L}`, { potTarget: 70, potLink: 'https://example.com/cagnotte' })).body;
  assert.equal(d.pot.share, 23.34, '70 € à trois, arrondi au centime supérieur');
  d = (await B('PUT', `/leagues/${L}/members/${BOB}`, { wish: 'Carte cadeau Amazon', paid: 1 })).body;
  assert.equal(d.members.find((m) => m.id === BOB).wish, 'Carte cadeau Amazon');
  assert.equal(d.pot.paid, 1);
  assert.equal((await B('PUT', `/leagues/${L}/members/${BOB}`, { paid: 2 })).status, 403, 'seul le créateur confirme');
  assert.equal((await B('PUT', `/leagues/${L}/members/${CHLOE}`, { wish: 'x' })).status, 403);
  d = (await A('PUT', `/leagues/${L}/members/${BOB}`, { paid: 2 })).body;
  assert.equal(d.pot.confirmed, 1);
  // Lien refusé : rien n'est enregistré, pas même le budget envoyé avec lui
  assert.equal((await A('PUT', `/leagues/${L}`, { potTarget: 90, potLink: 'http://example.com/cagnotte' })).status, 400);
  d = (await A('GET', `/leagues/${L}`)).body;
  assert.equal(d.pot.target, 70, 'le budget n\'a pas bougé');
  assert.equal(d.pot.link, 'https://example.com/cagnotte');
});

test('réglages : un champ vide est refusé sans rien enregistrer ; bilan : journée à venir ou inconnue', async () => {
  const before = (await A('GET', '/admin/overview')).body.settings;
  const r = await A('PUT', '/admin/settings', { fanBonus: before.fanBonus + 1, malusPenalty: '' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /valeur manquante/);
  assert.equal((await A('PUT', '/admin/settings', { bonusPerMatchday: null })).status, 400);
  assert.deepEqual((await A('GET', '/admin/overview')).body.settings, before, 'aucun réglage modifié, même ceux envoyés avec le champ vide');
  assert.match((await B('GET', '/admin/overview')).body.error, /administrateur de la plateforme/);
  assert.equal((await A('GET', '/recap/99')).status, 404, 'journée inconnue');
  assert.equal((await A('GET', '/recap/15')).body.started, false, 'journée à venir : pas encore de bilan');
  assert.equal((await A('GET', '/recap/14')).body.started, true);
});

test('sans session : accès refusé ; sans en-tête maison : écriture refusée', async () => {
  const anon = client();
  assert.equal((await anon('GET', '/matchday/15')).status, 401);
  assert.equal((await A('PUT', '/predictions/1', { home: 1, away: 0 }, { 'x-requested-with': '' })).status, 400);
  assert.equal((await B('GET', '/admin/overview')).status, 403);
  assert.equal((await D('GET', `/matchday/15?league=${L}`)).status, 404, 'pas membre');
});

test('prono : enregistrement, validation, limite de 2 bonus et 1 malus par journée', async () => {
  J15 = (await A('GET', `/matchday/15?league=${L}`)).body;
  assert.equal(J15.matches.length, 9);
  [m1, m2, m3] = J15.matches;
  assert.ok(m1.odds && m1.odds.home > 1, 'les cotes sont affichées');
  assert.equal((await A('PUT', `/predictions/${m1.id}`, { home: 2, away: 1, bonus: true })).status, 200);
  assert.equal((await A('PUT', `/predictions/${m2.id}`, { home: 1, away: 1, bonus: true, malus: true })).status, 200);
  assert.equal((await A('PUT', `/predictions/${m3.id}`, { home: 0, away: 0, bonus: true })).status, 400, 'troisième bonus refusé');
  assert.equal((await A('PUT', `/predictions/${m3.id}`, { home: 0, away: 0, malus: true })).status, 400, 'deuxième malus refusé');
  assert.equal((await A('PUT', `/predictions/${m3.id}`, { home: 0, away: 0 })).status, 200);
  assert.equal((await A('PUT', `/predictions/${m3.id}`, { home: -1, away: 0 })).status, 400);
  assert.equal((await A('PUT', `/predictions/${m3.id}`, { home: 1.5, away: 0 })).status, 400);
  // modifier le score ne touche pas aux jokers déjà posés
  const edit = await A('PUT', `/predictions/${m1.id}`, { home: 3, away: 1 });
  assert.equal(edit.body.prediction.bonus, true);
  assert.equal(edit.body.jokers.bonusUsed, 2);
  await B('PUT', `/predictions/${m1.id}`, { home: 0, away: 2 });
  await C('PUT', `/predictions/${m1.id}`, { home: 1, away: 1 });
  await D('PUT', `/predictions/${m1.id}`, { home: 3, away: 1 });
  await D('PUT', `/predictions/${m2.id}`, { home: 0, away: 3 });
  assert.deepEqual(all('SELECT home, away, n FROM pred_counts WHERE match_id = ? AND n > 0 ORDER BY home, away', m1.id).map((r) => `${r.home}-${r.away}:${r.n}`), ['0-2:1', '1-1:1', '3-1:2'], 'compteurs de tendance à jour, y compris après modification');
});

test('avant le coup d\'envoi, personne ne voit les pronos des autres', async () => {
  const v = (await B('GET', `/matchday/15?league=${L}`)).body.matches.find((m) => m.id === m1.id);
  assert.deepEqual(v.mine && [v.mine.home, v.mine.away], [0, 2]);
  assert.deepEqual(v.others, []);
  assert.equal(v.crowd, null, 'pas de tendance générale non plus');
  assert.equal(v.predCount, 3, 'on voit seulement combien de membres ont pronostiqué');
  assert.equal((await B('GET', '/players/1')).body.recent.length, 0, 'rien non plus sur le profil du joueur');
});

test('espionnage : révèle les pronos d\'un joueur de sa clique, 2 fois par saison', async () => {
  assert.equal((await D('POST', '/spy', { targetId: ALICE, matchday: 15 })).status, 404, 'pas de clique commune');
  const r = await B('POST', '/spy', { targetId: ALICE, matchday: 15, league: L });
  assert.equal(r.status, 200);
  const v = r.body.matches.find((m) => m.id === m1.id);
  assert.equal(v.others.length, 1);
  assert.deepEqual([v.others[0].userId, v.others[0].home, v.others[0].away, v.others[0].spied], [ALICE, 3, 1, true]);
  assert.equal(r.body.jokers.spiesLeft, 1);
  assert.equal((await B('POST', '/spy', { targetId: ALICE, matchday: 15 })).status, 400, 'déjà espionné');
  assert.equal((await B('POST', '/spy', { targetId: BOB, matchday: 15 })).status, 400, 'pas soi-même');
  assert.equal((await B('POST', '/spy', { targetId: CHLOE, matchday: 16 })).status, 200);
  assert.equal((await B('POST', '/spy', { targetId: CHLOE, matchday: 17 })).status, 400, 'plus d\'espionnage');
});

test('rappel 2 h avant le coup d\'envoi pour les joueurs sans prono, une seule fois, désactivable', async () => {
  for (const id of [ALICE, BOB, CHLOE]) run('INSERT INTO push_subs(endpoint, user_id, p256dh, auth, created_at) VALUES(?,?,?,?,?)', `https://push.example/${id}`, id, 'k', 'a', 'x');
  assert.equal((await C('PUT', '/profile', { prefs: { remind: false } })).status, 200);
  at(new Date(Date.parse(m2.kickoff) - 90 * 60e3).toISOString());
  run('DELETE FROM notifications');
  await notify.sendReminders();
  // Quatre matchs à 20 h : Alice en a pronostiqué deux, Bob aucun, Chloé a coupé les rappels
  const same = J15.matches.filter((m) => m.kickoff === m2.kickoff).length;
  const forAlice = all('SELECT * FROM notifications WHERE user_id = 1');
  assert.equal(forAlice.length, 1);
  assert.match(forAlice[0].title, new RegExp(`${same - 2} matchs sans prono`));
  const forBob = all('SELECT * FROM notifications WHERE user_id = 3');
  assert.equal(forBob.length, 1, 'un seul rappel groupé');
  assert.match(forBob[0].title, new RegExp(`${same} matchs sans prono`));
  assert.equal(all('SELECT * FROM notifications WHERE user_id = 4').length, 0, 'préférence respectée');
  await notify.sendReminders();
  assert.equal(all('SELECT * FROM notifications WHERE user_id = 3').length, 1, 'pas de doublon');
  await C('PUT', '/profile', { prefs: { remind: true } });
});

test('au coup d\'envoi : prono verrouillé, pronos de la clique visibles, tendance générale révélée', async () => {
  at(new Date(Date.parse(m1.kickoff) + 60e3).toISOString());
  const late = await B('PUT', `/predictions/${m1.id}`, { home: 5, away: 5 });
  assert.equal(late.status, 409);
  assert.match(late.body.error, /verrouillé/);
  assert.equal((await B('DELETE', `/predictions/${m1.id}`)).status, 409);
  const v = (await C('GET', `/matchday/15?league=${L}`)).body.matches.find((m) => m.id === m1.id);
  assert.equal(v.started, true);
  assert.deepEqual(v.others.map((o) => `${o.userId}:${o.home}-${o.away}`).sort(), ['1:3-1', '3:0-2'], 'David, hors clique, n\'apparaît pas');
  assert.deepEqual([v.crowd.n, v.crowd.home, v.crowd.draw, v.crowd.away], [4, 50, 25, 25]);
  const solo = (await D('GET', '/matchday/15')).body.matches.find((m) => m.id === m1.id);
  assert.deepEqual(solo.others, [], 'hors ligue : seulement la tendance générale');
  assert.equal(solo.crowd.n, 4);
});

test('évolution du score : chacun sait ce que rapporte son prono à l\'instant T', async () => {
  notify.outbox.length = 0;
  await A('PUT', `/admin/matches/${m1.id}`, { status: 'live', homeScore: 0, awayScore: 0, clock: "1'" });
  await notify.sendScoreUpdates();
  assert.equal(notify.outbox.length, 0, 'le coup d\'envoi à 0-0 n\'est pas un but');
  await A('PUT', `/admin/matches/${m1.id}`, { homeScore: 1, awayScore: 0, clock: "23'" });
  await notify.sendScoreUpdates();
  const forAlice = notify.outbox.find((n) => n.userId === ALICE), forBob = notify.outbox.find((n) => n.userId === BOB);
  assert.match(forAlice.title, /But · .+ 1-0 .+ \(23'\)/);
  assert.match(forAlice.body, /Ton prono 3-1 : pour l'instant \+1 pt \(bon résultat\)/);
  assert.match(forAlice.body, /1er sur 3 dans Les Potes/, 'position en direct dans la clique');
  assert.match(forBob.body, /Ton prono 0-2 : pour l'instant 0 pt/);
  assert.equal(notify.outbox.some((n) => n.userId === DAVID), false, 'pas d\'abonnement push : pas d\'envoi');
  const lb = (await A('GET', `/leaderboard?league=${L}`)).body;
  assert.equal(lb.liveNow, true);
  assert.equal(lb.rows.find((r) => r.name === 'Alice').live, 1, 'le classement de la clique vit en direct');
});

test('fin de match : points, bonus ×2, malus de clique, classements et notification', async () => {
  // Résultat 3-1 : Alice (bonus) et David ont le score exact ; Bob et Chloé se trompent
  run('DELETE FROM notifications');
  assert.equal((await A('PUT', `/admin/matches/${m1.id}`, { status: 'finished', homeScore: 3, awayScore: 1 })).status, 200);
  const exact = m1.odds.home >= 4 ? 5 : 3;
  let lb = (await A('GET', `/leaderboard?league=${L}`)).body;
  assert.deepEqual(totals(lb.rows), { Alice: exact * 2, Bob: 0, 'Chloé': 0 });
  assert.equal(lb.rows[0].rank, 1);
  let gl = (await D('GET', '/leaderboard')).body;
  assert.equal(gl.scope, 'global');
  assert.deepEqual(totals(gl.rows), { Alice: exact * 2, David: exact, Bob: 0, 'Chloé': 0 });
  assert.deepEqual([gl.me.name, gl.me.rank, gl.players], ['David', 2, 4]);
  assert.equal(get('SELECT pts FROM predictions WHERE user_id = 1 AND match_id = ?', m1.id).pts, exact * 2, 'points enregistrés sur le prono');

  await notify.sendResults([get('SELECT * FROM matches WHERE id = ?', m1.id)]);
  const n = get('SELECT * FROM notifications WHERE user_id = 1');
  assert.match(n.title + ' ' + n.body, new RegExp(`\\+${exact * 2} pts`), 'la notif annonce les points marqués');

  // Deuxième match : Alice avait 1-1 avec un malus -> les membres de SA clique perdent 3 points, pas les autres joueurs
  at(new Date(Date.parse(m2.kickoff) + 60e3).toISOString());
  await A('PUT', `/admin/matches/${m2.id}`, { status: 'finished', homeScore: 1, awayScore: 1 });
  lb = (await A('GET', `/leaderboard?league=${L}`)).body;
  const row = (name) => lb.rows.find((r) => r.name === name);
  assert.equal(row('Bob').total, -3);
  assert.equal(row('Chloé').total, -3);
  assert.equal(row('Alice').malusDealt, 1);
  gl = (await D('GET', '/leaderboard')).body;
  assert.equal(gl.rows.find((r) => r.name === 'Bob').total, 0, 'le malus ne sort pas de la clique');
  assert.equal(gl.rows.find((r) => r.name === 'David').total, exact);
  run('DELETE FROM notifications');
  await notify.sendResults([get('SELECT * FROM matches WHERE id = ?', m2.id)]);
  assert.match(get('SELECT * FROM notifications WHERE user_id = 3 AND title LIKE ?', '%Malus%').title, /Malus de Alice : −3 pts/);
  assert.equal(get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = 2').c, 0);
  const day = (await A('GET', `/leaderboard?league=${L}&matchday=15`)).body;
  assert.equal(day.rows[0].name, 'Alice');
});

test('un score corrigé est recalculé sans doublon', async () => {
  const before = get('SELECT total, played, exact, upset FROM user_scores WHERE user_id = 2');
  await A('PUT', `/admin/matches/${m1.id}`, { homeScore: 4, awayScore: 1 });
  board.flush();
  assert.equal(get('SELECT total FROM user_scores WHERE user_id = 2').total, before.total - (m1.odds.home >= 4 ? 5 : 3) + 1, 'David passe du score exact au bon résultat');
  await A('PUT', `/admin/matches/${m1.id}`, { homeScore: 3, awayScore: 1 });
  await scorer.run(); await scorer.run();
  board.flush();
  assert.deepEqual({ ...get('SELECT total, played, exact, upset FROM user_scores WHERE user_id = 2') }, { ...before });
  const sum = get('SELECT COALESCE(SUM(pts), 0) AS s FROM predictions WHERE user_id = 1').s;
  assert.equal(get('SELECT pts FROM user_scores WHERE user_id = 1').pts, sum, 'le total correspond à la somme des pronos');
  await scorer.rebuild();
  assert.equal(get('SELECT pts FROM user_scores WHERE user_id = 1').pts, sum, 'un recalcul complet redonne le même total');
});

test('fin de journée : bilan avec gain, scores de la clique, général et rang global', async () => {
  // On termine tous les matchs restants de la journée
  for (const m of J15.matches.slice(2)) await A('PUT', `/admin/matches/${m.id}`, { status: 'finished', homeScore: 0, awayScore: 0 });
  at(new Date(Date.parse(J15.matches[8].kickoff) + 2 * 3600e3).toISOString());
  run('DELETE FROM notifications');
  assert.equal(await notify.sendRecaps(), 3, 'un bilan par joueur abonné');
  const n = get('SELECT * FROM notifications WHERE user_id = 3');
  assert.match(n.title, /Journée 15 terminée · −3 pts pour toi/);
  assert.match(n.body, /Les Potes — la journée : 1\. Alice \d+ · /);
  assert.match(n.body, /Général : .*Toi -3.* → tu es 2e sur 3/);
  assert.match(n.body, /Compétition Cliquebet : \d+e sur 4/);
  assert.equal(n.url, '/#/bilan/15');
  assert.equal(await notify.sendRecaps(), 0, 'envoyé une seule fois');
  const r = (await B('GET', `/recap/15?league=${L}`)).body;
  assert.equal(r.complete, true);
  assert.equal(r.gain, -3);
  assert.equal(r.league.day.length, 3);
  assert.equal(r.global.players, 4);
});

test('duel : comparaison de deux joueurs', async () => {
  const d = (await B('GET', '/compare?a=3&b=1')).body;
  assert.equal(d.a.name, 'Bob');
  assert.equal(d.b.name, 'Alice');
  assert.equal(d.matches.total, 1, 'un seul match pronostiqué par les deux');
  assert.equal(d.matches.b, 1);
  assert.equal(d.series.find((s) => s.n === 15).b, d.b.total);
  assert.equal((await B('GET', '/compare?a=3&b=3')).status, 400);
});

test('paris de saison : validations, secret jusqu\'au verrouillage, visibles dans la clique ensuite', async () => {
  at('2026-12-23T12:00:00Z');
  await A('PUT', '/admin/settings', { seasonLock: '2026-12-24T00:00:00Z' });
  const teams = (await A('GET', '/state')).body.teams;
  const id = (name) => teams.find((t) => t.name === name).id;
  const bets = { champion: id('Paris SG'), second: id('Marseille'), third: id('Lens'), relegated: [id('Le Mans'), id('Angers'), id('Le Havre')], flop: id('Lyon'), surprise: id('Lens'), scorer: 'Esteban Lepaul', assist: '' };
  assert.equal((await A('PUT', '/season/bets', bets)).status, 200);
  assert.equal((await A('PUT', '/season/bets', { ...bets, second: bets.champion })).status, 400, 'podium avec doublon');
  assert.equal((await A('PUT', '/season/bets', { ...bets, flop: id('Lens') })).status, 400, 'flop hors habitués');
  assert.equal((await A('PUT', '/season/bets', { ...bets, surprise: id('Paris SG'), champion: id('Lens'), third: id('Nice') })).status, 400, 'surprise parmi les habitués');
  const before = (await B('GET', `/season?league=${L}`)).body;
  assert.equal(before.all, null);
  assert.equal(before.filled.find((f) => f.userId === ALICE).done, true);
  at('2026-12-24T00:00:01Z');
  assert.equal((await B('PUT', '/season/bets', bets)).status, 409);
  const after = (await B('GET', `/season?league=${L}`)).body;
  assert.equal(after.all.find((x) => x.userId === ALICE).bets.scorer, 'Esteban Lepaul');
  // Clôture : les points de saison rejoignent le classement général
  const st = (await A('GET', '/stats/league')).body.table.map((t) => t.teamId);
  const total = get('SELECT total FROM user_scores WHERE user_id = 1').total;
  assert.equal((await A('POST', '/admin/season/close', { standings: st, scorers: ['Esteban Lepaul'], assists: [] })).status, 200);
  const gained = get('SELECT season_pts, total FROM user_scores WHERE user_id = 1');
  assert.ok(gained.season_pts >= 8 && gained.total === total + gained.season_pts);
  await A('DELETE', '/admin/season/close');
  assert.equal(get('SELECT total FROM user_scores WHERE user_id = 1').total, total);
});

test('widget : jeton personnel, prono rapide, verrouillage identique', async () => {
  at('2026-12-23T12:00:00Z');
  const next = get(`SELECT id FROM matches WHERE matchday = 16 ORDER BY kickoff LIMIT 1`).id;
  const { token } = (await C('POST', '/widget-token')).body;
  const anon = client();
  assert.equal((await anon('GET', '/widget/next')).status, 401);
  const w = await anon('GET', `/widget/next?token=${token}`);
  assert.equal(w.status, 200);
  assert.equal(w.body.player, 'Chloé');
  assert.equal(w.body.matches[0].id, next);
  const post = (body) => fetch(`${base}/widget/predict`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const body = await (await post({ matchId: next, home: 2, away: 0 })).json();
  assert.deepEqual(body.matches[0].prediction, { home: 2, away: 0, bonus: false, malus: false });
  assert.equal((await post({ matchId: m1.id, home: 2, away: 0 })).status, 409);
  await C('DELETE', '/widget-token');
  assert.equal((await anon('GET', `/widget/next?token=${token}`)).status, 401, 'jeton révoqué');
});

test('aide à la décision : classement, fiche équipe, analyse de match', async () => {
  const lg = (await A('GET', '/stats/league')).body;
  assert.equal(lg.table.length, 18);
  assert.ok(lg.league.homeWinPct > 20 && lg.league.homeWinPct < 70);
  const m16 = get(`SELECT id, home_id FROM matches WHERE matchday = 16 ORDER BY kickoff LIMIT 1`);
  const pv = (await A('GET', `/stats/match/${m16.id}`)).body;
  const sum = pv.model.p.home + pv.model.p.draw + pv.model.p.away;
  assert.ok(Math.abs(sum - 1) < 0.01, 'probabilités cohérentes');
  assert.equal(pv.model.picks.length, 4);
  assert.ok(pv.home.vs.top && pv.home.avg.xgf != null, 'bilans contre le haut de tableau et xG estimé');
  const team = (await A('GET', `/stats/team/${m16.home_id}`)).body;
  assert.ok(team.results.length >= 10 && team.next.length > 0);
});

test('quitter une clique, transmission au plus ancien, suppression de compte', async () => {
  assert.equal((await B('DELETE', `/leagues/${L}/members/${CHLOE}`)).status, 403, 'seul le créateur retire un joueur');
  assert.equal((await A('DELETE', `/leagues/${L}/members/${ALICE}`)).status, 200);
  const d = (await B('GET', `/leagues/${L}`)).body;
  assert.equal(d.ownerId, BOB, 'Bob, plus ancien membre, reprend la clique');
  assert.equal(d.members.length, 2);
  assert.equal((await D('DELETE', '/profile', { password: 'mauvais' })).status, 403);
  assert.equal((await D('DELETE', '/profile', { password: 'secret1' })).status, 200);
  assert.equal(get('SELECT COUNT(*) AS c FROM predictions WHERE user_id = 2').c, 0);
  assert.equal((await D('GET', '/state')).status, 401);
  board.flush();
  assert.equal((await A('GET', '/leaderboard')).body.players, 3);
});

test('coach IA : désactivé proprement sans clé API', async () => {
  const st = (await A('GET', '/coach/status')).body;
  if (!process.env.ANTHROPIC_API_KEY && !process.env.COACH_MOCK) assert.equal(st.enabled, false);
});

test('le Coach joue comme tout le monde : prono posé juste avant le coup d\'envoi, révélé ensuite', async () => {
  const game = require('../server/game');
  const m16 = all('SELECT id, kickoff FROM matches WHERE matchday = 16 ORDER BY kickoff')[0];
  at(new Date(Date.parse(m16.kickoff) - 10 * 60e3).toISOString());
  assert.ok(game.coachPlays() >= 1);
  assert.equal(game.coachPlays(), 0, 'un seul prono par match');
  let v = (await B('GET', `/matchday/16?league=${L}`)).body.matches.find((m) => m.id === m16.id);
  assert.equal(v.coach, null, 'secret avant le coup d\'envoi');
  at(new Date(Date.parse(m16.kickoff) + 60e3).toISOString());
  v = (await B('GET', `/matchday/16?league=${L}`)).body.matches.find((m) => m.id === m16.id);
  assert.ok(v.coach && v.coach.home >= 0);
  assert.equal((await client()('POST', '/auth/register', { username: 'Le Coach', password: 'secret1' })).status, 409, 'pseudo réservé');
  assert.equal((await client()('POST', '/auth/login', { username: 'Le Coach', password: 'bot' })).status, 401, 'personne ne se connecte à sa place');
});

test('réactions sur les pronos de la clique, après le coup d\'envoi seulement', async () => {
  const m16 = all('SELECT id, kickoff FROM matches WHERE matchday = 16 ORDER BY kickoff');
  // Chloé a pronostiqué le premier match de la J16 (via le widget) : Bob réagit
  assert.equal((await B('PUT', `/leagues/${L}/reactions`, { matchId: m16[8].id, targetId: CHLOE, emoji: '🔥' })).status, 409, 'match pas commencé');
  assert.equal((await B('PUT', `/leagues/${L}/reactions`, { matchId: m16[0].id, targetId: CHLOE, emoji: '💩' })).status, 400);
  assert.equal((await B('PUT', `/leagues/${L}/reactions`, { matchId: m16[0].id, targetId: CHLOE, emoji: '🤡' })).status, 200);
  const v = (await C('GET', `/matchday/16?league=${L}`)).body.matches.find((m) => m.id === m16[0].id);
  assert.deepEqual(v.mine.reactions.counts, [{ emoji: '🤡', n: 1 }]);
  await B('PUT', `/leagues/${L}/reactions`, { matchId: m16[0].id, targetId: CHLOE, emoji: null });
  assert.deepEqual((await C('GET', `/matchday/16?league=${L}`)).body.matches.find((m) => m.id === m16[0].id).mine.reactions.counts, []);
});

test('remplissage express : le prono conseillé sur les matchs vides, sans toucher aux autres', async () => {
  at('2026-12-23T12:00:00Z');
  const r = await C('POST', '/matchday/17/autofill', { league: L });
  assert.equal(r.status, 200);
  assert.equal(r.body.filled, 9);
  assert.ok(r.body.matches.every((m) => m.mine));
  assert.equal((await C('POST', '/matchday/17/autofill', {})).body.filled, 0);
});

test('club de cœur : bonus supporter sur score exact, choix définitif, derby de clochers dans la clique', async () => {
  at('2026-12-23T12:00:00Z');
  const m = all('SELECT * FROM matches WHERE matchday = 18 ORDER BY kickoff')[0];
  // Bob supporte l'équipe à domicile, Chloé celle à l'extérieur : c'est un derby dans leur clique
  assert.equal((await B('PUT', '/profile', { favTeam: m.home_id })).status, 200);
  assert.equal((await B('PUT', '/profile', { favTeam: m.away_id })).status, 409, 'un seul club pour la saison');
  assert.equal((await C('PUT', '/profile', { favTeam: m.away_id })).status, 200);
  assert.equal((await B('GET', '/state')).body.user.favTeam, m.home_id);
  const r = await B('PUT', `/predictions/${m.id}`, { home: 2, away: 0 });
  assert.equal(r.body.prediction.fan, true);
  await C('PUT', `/predictions/${m.id}`, { home: 0, away: 1 });
  const v = (await B('GET', `/matchday/18?league=${L}`)).body.matches.find((x) => x.id === m.id);
  assert.equal(v.myClub, true);
  assert.deepEqual(v.derby, { home: [BOB], away: [CHLOE], stake: 2 });
  const before = get('SELECT total FROM user_scores WHERE user_id = ?', BOB).total;
  const lbBefore = (await B('GET', `/leaderboard?league=${L}`)).body.rows;
  at(new Date(Date.parse(m.kickoff) + 60e3).toISOString());
  await A('PUT', `/admin/matches/${m.id}`, { status: 'finished', homeScore: 2, awayScore: 0 });
  const exact = m.odds_home >= 4 ? 5 : 3;
  assert.equal(get('SELECT total FROM user_scores WHERE user_id = ?', BOB).total, before + exact + 2, 'score exact + 2 points de supporter');
  const lb = (await B('GET', `/leaderboard?league=${L}`)).body;
  const gain = (id) => lb.rows.find((x) => x.userId === id).total - lbBefore.find((x) => x.userId === id).total;
  assert.equal(gain(BOB), exact + 2 + 2, 'Bob gagne aussi le derby');
  assert.equal(gain(CHLOE), -2, 'Chloé le perd');
  assert.deepEqual(lb.derbies.map((d) => [d.winners, d.losers]), [[[BOB], [CHLOE]]]);
});

test('championnat de la clique : un duel par journée, classement victoires / nuls / défaites', async () => {
  const d = (await B('GET', `/leagues/${L}/duels`)).body;
  assert.equal(d.table.length, 2, 'Bob et Chloé (Alice a quitté la clique)');
  const done = d.rounds.filter((r) => r.state === 'done');
  assert.ok(done.length >= 1);
  assert.ok(done.every((r) => r.pairs.length === 1 && r.pairs[0].a.score != null));
  const played = d.table.reduce((s, r) => s + r.p, 0);
  assert.equal(played, done.length * 2);
  assert.equal(d.table.reduce((s, r) => s + r.w, 0), d.table.reduce((s, r) => s + r.l, 0), 'autant de victoires que de défaites');
  const md = (await B('GET', `/matchday/19?league=${L}`)).body;
  assert.equal(md.duel.opp.userId, CHLOE);
  assert.equal(md.duel.state, 'next');
});

test('paris de potes : défi sur un match, acceptation, résultat sur l\'ardoise, dette réglée par le gagnant', async () => {
  const m = all('SELECT * FROM matches WHERE matchday = 20 ORDER BY kickoff')[0];
  at(new Date(Date.parse(m.kickoff) - 3 * 3600e3).toISOString());
  assert.equal((await B('POST', `/leagues/${L}/wagers`, { toId: BOB, matchId: m.id, stake: 'Une bière' })).status, 400, 'pas contre soi-même');
  assert.equal((await B('POST', `/leagues/${L}/wagers`, { toId: ALICE, matchId: m.id, stake: 'Une bière' })).status, 404, 'seulement entre membres de la clique');
  const r = await B('POST', `/leagues/${L}/wagers`, { toId: CHLOE, matchId: m.id, stake: 'Une bière' });
  assert.equal(r.status, 200);
  assert.equal((await B('POST', `/leagues/${L}/wagers`, { toId: CHLOE, matchId: m.id, stake: 'Un café' })).status, 409, 'un seul pari à la fois sur le même match');
  const st = (await C('GET', '/state')).body;
  assert.equal(st.wagerInbox.length, 1);
  assert.equal(st.wagerInbox[0].from.id, BOB);
  assert.match(get('SELECT title FROM notifications WHERE user_id = ? ORDER BY id DESC', CHLOE).title, /te lance un pari/);
  assert.equal((await B('PUT', `/leagues/${L}/wagers/${r.body.id}`, { action: 'accept' })).status, 403, 'seul le joueur défié répond');
  assert.equal((await C('PUT', `/leagues/${L}/wagers/${r.body.id}`, { action: 'accept' })).status, 200);
  await B('PUT', `/predictions/${m.id}`, { home: 1, away: 0 });
  await C('PUT', `/predictions/${m.id}`, { home: 0, away: 2 });
  at(new Date(Date.parse(m.kickoff) + 60e3).toISOString());
  // Match marqué terminé avant la saisie du score : rien ne casse, le pari attend
  run(`UPDATE matches SET status = 'finished', home_score = NULL, away_score = NULL WHERE id = ?`, m.id);
  assert.equal(require('../server/wagers').resolveDue(), 0);
  assert.equal((await C('GET', `/leagues/${L}/wagers`)).status, 200);
  await A('PUT', `/admin/matches/${m.id}`, { status: 'finished', homeScore: 2, awayScore: 0 });
  require('../server/wagers').resolveDue();
  const v = (await C('GET', `/leagues/${L}/wagers`)).body;
  assert.equal(v.debts.length, 1);
  assert.equal(v.debts[0].winnerId, BOB);
  assert.deepEqual([v.debts[0].from.score, v.debts[0].to.score], [1, 0]);
  assert.deepEqual(v.table.map((x) => [x.userId, x.owed, x.owes]).sort(), [[BOB, 1, 0], [CHLOE, 0, 1]].sort());
  assert.match(get('SELECT title FROM notifications WHERE user_id = ? ORDER BY id DESC', CHLOE).title, /Pari perdu/);
  assert.equal((await C('PUT', `/leagues/${L}/wagers/${r.body.id}`, { action: 'settle' })).status, 403, 'le perdant ne peut pas effacer sa dette');
  assert.equal((await B('PUT', `/leagues/${L}/wagers/${r.body.id}`, { action: 'settle' })).status, 200);
  assert.equal((await B('GET', `/leagues/${L}/wagers`)).body.debts.length, 0);
  // Un défi resté sans réponse expire au coup d'envoi
  const m2 = all('SELECT * FROM matches WHERE matchday = 21 ORDER BY kickoff')[0];
  at(new Date(Date.parse(m2.kickoff) - 3600e3).toISOString());
  const r2 = await C('POST', `/leagues/${L}/wagers`, { toId: BOB, scope: 'day', matchday: 21, stake: 'Le perdant fait la vaisselle' });
  assert.equal(r2.status, 200);
  at(new Date(Date.parse(m2.kickoff) + 60e3).toISOString());
  assert.equal((await B('PUT', `/leagues/${L}/wagers/${r2.body.id}`, { action: 'accept' })).status, 409);
  assert.equal(get('SELECT status FROM wagers WHERE id = ?', r2.body.id).status, 'expired');
  // Match avancé après le lancement du pari : on ne peut plus l'accepter une fois le match parti
  const m3 = all(`SELECT * FROM matches WHERE matchday = 22 AND status = 'scheduled' ORDER BY kickoff`)[0];
  at(new Date(Date.parse(m3.kickoff) - 48 * 3600e3).toISOString());
  const r3 = await C('POST', `/leagues/${L}/wagers`, { toId: BOB, matchId: m3.id, stake: 'Un café' });
  assert.equal(r3.status, 200);
  run('UPDATE matches SET kickoff = ? WHERE id = ?', new Date(Date.parse(m3.kickoff) - 47 * 3600e3).toISOString(), m3.id);
  at(new Date(Date.parse(m3.kickoff) - 46 * 3600e3).toISOString());
  assert.equal((await B('PUT', `/leagues/${L}/wagers/${r3.body.id}`, { action: 'accept' })).status, 409, 'match avancé et déjà parti');
});

test('mode supporter : le pack du club de cœur et le nom des derbys sont fournis à l\'app', async () => {
  const st = (await B('GET', '/state')).body;
  const om = get(`SELECT id FROM teams WHERE ext_id = '176'`), psg = get(`SELECT id FROM teams WHERE ext_id = '160'`);
  assert.equal(st.fanPacks[om.id].cry, 'Allez l\'OM !');
  assert.equal(st.fanPacks[om.id].de, 'de l\'OM');
  assert.equal(st.fanPacks[psg.id].de, 'du PSG');
  assert.equal(st.derbyNames[`${om.id}-${psg.id}`], 'Le Classique');
  assert.equal(st.derbyNames[`${psg.id}-${om.id}`], 'Le Classique');
  // Tous les clubs de la saison ont leur pack, avec deux couleurs valides
  for (const t of st.teams) { const p = st.fanPacks[t.id]; assert.ok(p, `pack manquant pour ${t.name}`); assert.match(p.c1, /^#[0-9A-F]{6}$/i); assert.match(p.c2, /^#[0-9A-F]{6}$/i); assert.ok(p.cry && p.fans && p.home && p.hype && p.homeLine && p.win); }
  const le = get(`SELECT id FROM teams WHERE ext_id = '2697'`);
  if (le) assert.equal(st.fanPacks[le.id].de, 'du Mans FC');
});

test('mode supporter : « au Vélodrome », « à Bollaert », « à la Meinau »', async () => {
  const st = (await B('GET', '/state')).body;
  const at = (ext) => st.fanPacks[get('SELECT id FROM teams WHERE ext_id = ?', ext).id].at;
  assert.equal(at('176'), 'au Vélodrome');
  assert.equal(at('175'), 'à Bollaert');
  assert.equal(at('180'), 'à la Meinau');
  assert.equal(at('172'), 'à l\'Abbé-Deschamps');
});

test('aperçu de lien : un lien d\'invitation porte le nom de la clique, sans faille d\'injection', async () => {
  const lg = (await A('POST', '/leagues', { name: 'Clique <b>"OG"</b>' })).body;
  const st = (await A('GET', '/state')).body;
  const code = st.leagues.find((l) => l.id === lg.id).code;
  const res = await fetch(`${base.replace('/api', '')}/?invite=${code}&by=${st.user.id}`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<meta property="og:title" content="[^"]* te défie sur Cliquebet/);
  assert.match(html, /Clique &lt;b&gt;&quot;OG&quot;&lt;\/b&gt;/);
  assert.ok(!html.includes('<b>"OG"</b>'));
  assert.match(html, /og:image" content="http[^"]+\/icons\/og\.png\?v=3"/);
  // Le code est appelé à une adresse propre à la version, que les caches peuvent garder sans risque
  const css = html.match(/href="(\/v\/[0-9a-f]{12}\/css\/app\.css)"/), js = html.match(/src="(\/v\/[0-9a-f]{12}\/js\/app\.js)"/);
  assert.ok(css && js);
  const plain = await (await fetch(`${base.replace('/api', '')}/?invite=INCONNU99`)).text();
  assert.match(plain, /<title>Cliquebet — les pronos Ligue 1 de ta clique<\/title>/);
});

test('page de présentation : autonome, invitation transmise, code douteux ignoré', async () => {
  const root = base.replace('/api', '');
  const res = await fetch(`${root}/bienvenue?invite=ABC123&by=4`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.ok(!res.headers.get('set-cookie'));
  assert.equal(html.match(/href="\/\?invite=ABC123&amp;by=4"/g).length, 2);
  // Seul /bienvenue est ouvert au public : chaque fichier chargé doit s'y trouver et répondre
  const files = [...new Set([...html.matchAll(/(?:src="|url\('|<link[^>]*href=")(\/[^"']+)/g)].map((m) => m[1]))];
  assert.ok(files.length >= 6);
  for (const f of files) { assert.match(f, /^\/bienvenue\//); assert.equal((await fetch(root + f)).status, 200, f); }
  assert.match(html, /og:image" content="http[^"]+\/bienvenue\/apercu\.jpg\?v=3"/);
  const bad = await (await fetch(`${root}/bienvenue?invite=${encodeURIComponent('"><script>')}`)).text();
  assert.ok(!bad.includes('"><script>') && bad.includes('href="/"'));
  assert.equal((await fetch(`${root}/bienvenue/autre`)).status, 404);
});

test('fil de la clique : qui a posé ses pronos (sans rien dévoiler), arrivées, paris ; réservé aux membres', async () => {
  const st = (await A('GET', '/state')).body;
  const lg = st.leagues[0];
  const f = (await A('GET', `/leagues/${lg.id}/feed`)).body;
  assert.ok(Array.isArray(f.items) && f.items.length > 0);
  assert.ok(f.items.some((i) => /crée la clique|rejoint la clique/.test(i.text)));
  if (f.posted) { assert.equal(f.posted.members.length, f.posted.total); assert.ok(!JSON.stringify(f.posted).includes('"home"')); }
  // Un joueur extérieur à la clique n'y a pas accès
  const solo = (await A('POST', '/leagues', { name: 'Fil privé' })).body;
  assert.equal((await B('GET', '/state')).status, 200);
  const out = await B('GET', `/leagues/${solo.id}/feed`);
  assert.ok([403, 404].includes(out.status), `statut ${out.status}`);
  // Le pari en cours apparaît sur la journée du joueur
  const md = (await A('GET', `/matchday/${st.currentMatchday}?league=${lg.id}`)).body;
  assert.ok(Array.isArray(md.myWagers));
});

test('sécurité : score non numérique refusé, hôte push inconnu refusé, autres sessions fermées au changement de mot de passe', async () => {
  const m = all(`SELECT id FROM matches WHERE status = 'scheduled' AND kickoff > ? ORDER BY kickoff DESC LIMIT 1`, new Date(Date.now() + 400 * 86400e3).toISOString())[0]
    || all(`SELECT id FROM matches WHERE status = 'scheduled' ORDER BY kickoff DESC LIMIT 1`)[0];
  assert.equal((await B('PUT', `/predictions/${m.id}`, { home: null, away: '' })).status, 400);
  assert.equal((await B('PUT', `/predictions/${m.id}`, { home: '1', away: 0 })).status, 400);
  assert.equal((await B('POST', '/push/subscribe', { endpoint: 'https://10.0.0.5:8443/x', keys: { p256dh: 'a', auth: 'b' } })).status, 400);
  assert.equal((await B('POST', '/push/subscribe', { endpoint: 'https://evil.example.com/push', keys: { p256dh: 'a', auth: 'b' } })).status, 400);
  assert.equal((await B('POST', '/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'a', auth: 'b' } })).status, 200);
  for (let i = 0; i < 7; i++) await B('POST', '/push/subscribe', { endpoint: `https://web.push.apple.com/dev${i}`, keys: { p256dh: 'a', auth: 'b' } });
  const me = (await B('GET', '/state')).body.user;
  assert.ok(get('SELECT COUNT(*) AS c FROM push_subs WHERE user_id = ?', me.id).c <= 5, '5 appareils au plus');
  // Deux sessions pour un nouveau compte ; le changement de mot de passe ferme l'autre
  const X = client(), Y = client();
  assert.equal((await X('POST', '/auth/register', { username: 'SessTest', password: 'secret12' })).status, 200);
  assert.equal((await Y('POST', '/auth/login', { username: 'SessTest', password: 'secret12' })).status, 200);
  assert.equal((await X('PUT', '/profile', { currentPassword: 'secret12', newPassword: 'secret34' })).status, 200);
  assert.equal((await X('GET', '/state')).status, 200);
  assert.equal((await Y('GET', '/state')).status, 401);
});

test('duels gravés : le départ d\'un membre ne réécrit pas une journée terminée', async () => {
  const duels = require('../server/duels');
  const lg = get('SELECT * FROM leagues ORDER BY id LIMIT 1');
  const before = duels.compute(lg).rounds.filter((r) => r.state === 'done');
  if (!before.length) return;
  const n = before[before.length - 1].n;
  const kept = all('SELECT a, b, sa, sb FROM duel_results WHERE league_id = ? AND matchday = ?', lg.id, n);
  assert.ok(kept.length > 0, 'la journée terminée est gravée');
  const victim = kept.find((k) => k.a !== lg.owner_id && k.a !== 0) || kept[0];
  const row = get('SELECT * FROM league_members WHERE league_id = ? AND user_id = ?', lg.id, victim.a);
  run('DELETE FROM league_members WHERE league_id = ? AND user_id = ?', lg.id, victim.a);
  require('../server/board').flush();
  const after = duels.compute(lg).rounds.find((r) => r.n === n);
  if (row) run('INSERT INTO league_members(league_id, user_id, joined_at, invited_by, wish, paid) VALUES(?,?,?,?,?,?)', row.league_id, row.user_id, row.joined_at, row.invited_by, row.wish, row.paid); // on remet le membre pour la suite
  assert.deepEqual(after.pairs.map((p) => [p.a.userId, p.b.userId, p.a.score, p.b.score]).sort(), kept.map((k) => [k.a, k.b, k.sa, k.sb]).sort());
});

test('coaching de mi-temps : un seul changement par journée, pendant la pause, sans « contre la cote », la clique est prévenue', async () => {
  const ms = all(`SELECT * FROM matches WHERE matchday = 25 AND status = 'scheduled' ORDER BY kickoff, id`);
  const m = ms[0], other = ms[1];
  at(new Date(Date.parse(m.kickoff) - 3600e3).toISOString());
  assert.equal((await B('PUT', `/predictions/${m.id}`, { home: 2, away: 0, bonus: true })).status, 200);
  assert.equal((await B('PUT', `/predictions/${other.id}`, { home: 1, away: 0 })).status, 200);
  assert.equal((await C('PUT', `/predictions/${m.id}`, { home: 1, away: 1 })).status, 200);
  at(new Date(Date.parse(m.kickoff) + 50 * 60e3).toISOString());
  run(`UPDATE matches SET status = 'live', clock = '38''', home_score = 0, away_score = 1, odds_home = 1.4, odds_draw = 4.5, odds_away = 7, manual = 1 WHERE id = ?`, m.id);
  board.flush();
  assert.equal((await B('PUT', `/predictions/${m.id}/halftime`, { home: 0, away: 2 })).status, 409, 'pas pendant le jeu');
  assert.equal((await B('PUT', `/predictions/${m.id}`, { home: 0, away: 2 })).status, 409, 'le prono normal reste verrouillé');
  run(`UPDATE matches SET clock = 'MT' WHERE id = ?`, m.id);
  board.flush();
  assert.equal((await B('GET', `/matchday/25?league=${L}`)).body.matches.find((x) => x.id === m.id).halftime, true);
  assert.equal((await B('PUT', `/predictions/${m.id}/halftime`, { home: 0, away: 0 })).status, 400, 'pas en dessous du score à la pause');
  assert.equal((await A('PUT', `/predictions/${m.id}/halftime`, { home: 0, away: 2 })).status, 400, 'il faut un prono posé avant le coup d\'envoi');
  const r = await B('PUT', `/predictions/${m.id}/halftime`, { home: 0, away: 2 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.prediction.ht, { home: 2, away: 0 });
  assert.equal(r.body.prediction.bonus, true, 'le bonus ×2 reste posé');
  assert.equal(r.body.jokers.halftimeUsed, m.id);
  assert.equal((await B('PUT', `/predictions/${m.id}/halftime`, { home: 1, away: 2 })).status, 409, 'une seule fois');
  run(`UPDATE matches SET status = 'live', clock = 'MT', home_score = 0, away_score = 0, manual = 1 WHERE id = ?`, other.id);
  board.flush();
  assert.equal((await B('PUT', `/predictions/${other.id}/halftime`, { home: 2, away: 0 })).status, 409, 'une seule fois par journée, tous matchs confondus');
  const seen = (await C('GET', `/matchday/25?league=${L}`)).body.matches.find((x) => x.id === m.id).others.find((o) => o.userId === BOB);
  assert.deepEqual([seen.home, seen.away, seen.ht], [0, 2, { home: 2, away: 0 }], 'la clique voit le changement et l\'ancien prono');
  assert.match(get('SELECT title FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1', CHLOE).title, /change son prono à la mi-temps/);
  // Victoire à l'extérieur à une cote de 7 : « contre la cote » vaudrait 5 points, le prono changé à la pause n'en vaut que 3 (×2 avec le bonus)
  run(`UPDATE matches SET status = 'finished', clock = NULL, home_score = 0, away_score = 2 WHERE id = ?`, m.id);
  run(`UPDATE matches SET status = 'scheduled', clock = NULL, home_score = NULL, away_score = NULL WHERE id = ?`, other.id);
  board.flush();
  await scorer.run();
  const p = get('SELECT pts, kind, ht FROM predictions WHERE user_id = ? AND match_id = ?', BOB, m.id);
  assert.deepEqual([p.pts, p.kind, p.ht], [6, 'exact', 1]);
});

test('photo de profil : JPEG nettoyé de ses métadonnées, visible seulement par la clique', async () => {
  const fs = require('fs'), path = require('path');
  const clean = Buffer.from(fs.readFileSync(path.join(__dirname, 'fixtures', 'avatar-64.txt'), 'utf8').trim(), 'base64');
  // On glisse un bloc EXIF avec une « position GPS » et des octets après la fin de l'image
  const exif = Buffer.from('Exif\0\0GPS-SECRET-48.8566,2.3522');
  const seg = Buffer.concat([Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255]), exif]);
  const dirty = Buffer.concat([clean.subarray(0, 2), seg, clean.subarray(2), Buffer.from('<script>alert(1)</script>')]);
  assert.equal((await B('PUT', '/profile/photo', { image: 'data:image/png;base64,iVBORw0KGgo=' })).status, 400);
  assert.equal((await B('PUT', '/profile/photo', { image: 'data:image/jpeg;base64,' + Buffer.from('pas une image du tout, vraiment pas, mais assez longue pour passer le premier contrôle de taille minimale requise').toString('base64') })).status, 400);
  const plain = await B('PUT', '/profile/photo', { image: 'data:image/jpeg;base64,' + clean.toString('base64') });
  assert.equal(plain.status, 200, 'un JPEG normal, tel que le navigateur l\'envoie, est accepté');
  assert.equal((await B('PUT', '/profile/photo', { image: 'data:image/jpeg;base64,' + clean.subarray(0, clean.length - 40).toString('base64') })).status, 400, 'un JPEG tronqué est refusé');
  const r = await B('PUT', '/profile/photo', { image: 'data:image/jpeg;base64,' + dirty.toString('base64') });
  assert.equal(r.status, 200);
  assert.match(r.body.photo, /^\/avatars\/[0-9a-f]{24}\.jpg$/);
  const res = await fetch(base.replace('/api', '') + r.body.photo);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /image\/jpeg/);
  const stored = Buffer.from(await res.arrayBuffer());
  assert.equal(stored.includes('GPS-SECRET'), false, 'aucune métadonnée conservée');
  assert.equal(stored.includes('<script>'), false, 'rien après la fin de l\'image');
  assert.deepEqual([stored[0], stored[1], stored[stored.length - 2], stored[stored.length - 1]], [0xff, 0xd8, 0xff, 0xd9]);
  assert.equal((await C('GET', '/state')).body.photos[BOB], r.body.photo, 'sa clique la voit');
  const X = client();
  await X('POST', '/auth/register', { username: 'Inconnu', password: 'secret12' });
  assert.equal((await X('GET', '/state')).body.photos[BOB], undefined, 'un joueur hors de ses cliques ne la reçoit pas');
  assert.equal((await B('DELETE', '/profile/photo')).status, 200);
  assert.equal((await fetch(base.replace('/api', '') + r.body.photo)).status, 404);
  assert.equal((await fetch(base.replace('/api', '') + plain.body.photo)).status, 404, 'l\'ancienne photo est supprimée quand on en change');
  assert.equal((await B('GET', '/state')).body.photos[BOB], undefined);
});

test('parler local : chaque club a son lexique, ses formules et son nom de parler', async () => {
  const st = (await B('GET', '/state')).body;
  for (const t of st.teams) {
    const p = st.fanPacks[t.id].p;
    assert.ok(p && p.lang, `parler manquant pour ${t.name}`);
    for (const k of ['mate', 'hello', 'saved', 'miss', 'great', 'fail', 'hurry', 'nobody', 'cheers', 'bye']) assert.ok(typeof p[k] === 'string' && p[k].length > 2, `${t.name} : formule « ${k} » manquante`);
    assert.ok(p.words.length >= 4 && p.words.every((w) => w.length === 2 && w[0] && w[1]), `${t.name} : lexique incomplet`);
  }
  const om = get(`SELECT id FROM teams WHERE ext_id = '176'`), lens = get(`SELECT id FROM teams WHERE ext_id = '175'`);
  assert.match(st.fanPacks[om.id].p.nobody, /dégun/);
  assert.match(st.fanPacks[lens.id].p.mate, /biloute/);
});

test('je regarde le match et synchro télé : pointage, calage à la seconde, direct retardé pour ce joueur seulement', async () => {
  const m = all(`SELECT * FROM matches WHERE matchday = 26 AND status = 'scheduled' ORDER BY kickoff, id`)[0];
  const k = Date.parse(m.kickoff);
  at(new Date(k - 2 * 3600e3).toISOString());
  assert.equal((await B('POST', `/match/${m.id}/watch`, { mode: 'bar' })).status, 400, 'pas de pointage deux heures avant');
  assert.equal((await B('PUT', `/predictions/${m.id}`, { home: 1, away: 0 })).status, 200);
  // 30e minute : 1-0 depuis la 10e, puis 1-1 il y a 20 secondes
  const t = k + 30 * 60e3;
  at(new Date(t).toISOString());
  run(`UPDATE matches SET status = 'live', clock = '30''', home_score = 1, away_score = 1, manual = 1 WHERE id = ?`, m.id);
  const d = { periods: { k1: k, ht: null, k2: null, ft: null }, lineups: null, stats: null, momentum: null, ht: null, added: {},
    events: [{ kind: 'goal', side: 'h', min: '10\'', player: 'A', ts: k + 10 * 60e3, score: [1, 0] }, { kind: 'goal', side: 'a', min: '30\'', player: 'B', ts: t - 20e3, score: [1, 1] }],
    feed: [{ min: '10\'', kind: 'goal', side: 'h', text: 'But', ts: k + 10 * 60e3 }, { min: '30\'', kind: 'goal', side: 'a', text: 'But', ts: t - 20e3 }] };
  run('INSERT OR REPLACE INTO match_details(match_id, fetched_at, final, data) VALUES(?,?,0,?)', m.id, Date.now(), JSON.stringify(d));
  board.flush();
  assert.equal((await B('POST', `/match/${m.id}/watch`, { mode: 'bar' })).body.mode, 'bar');
  let det = (await B('GET', `/match/${m.id}/details`)).body;
  assert.deepEqual([det.homeScore, det.awayScore, det.sync.delay, det.sync.active, det.watch.me.mode, det.watch.me.synced, det.watch.total], [1, 1, 0, false, 'bar', false, 1]);
  // Sa télé affiche 29:15 alors que le match en est à 30:00 : 45 secondes de retard
  assert.equal((await B('POST', `/match/${m.id}/tvsync`, { min: 80, sec: 0, half: 2 })).status, 400, 'la seconde période n\'a pas commencé');
  assert.equal((await B('POST', `/match/${m.id}/tvsync`, { min: 5, sec: 0, half: 1 })).status, 400, '25 minutes de retard : refusé');
  const s = (await B('POST', `/match/${m.id}/tvsync`, { min: 29, sec: 15, half: 1 })).body;
  assert.deepEqual([s.delay, s.exact], [45, true]);
  det = (await B('GET', `/match/${m.id}/details`)).body;
  assert.deepEqual([det.homeScore, det.awayScore, det.events.length, det.feed.length, det.clock, det.sync.active, det.watch.me.synced], [1, 0, 1, 1, '30\'', true, true], 'l\'égalisation n\'est pas encore passée à sa télé');
  const mine = (await B('GET', '/matchday/26')).body.matches.find((x) => x.id === m.id);
  assert.deepEqual([mine.homeScore, mine.awayScore, mine.tvDelayed, mine.mine.points.kind], [1, 0, 45, 'exact'], 'ses points en direct suivent le score de sa télé');
  // Un autre joueur, sans réglage, voit le direct réel ; un pote de clique voit qui regarde
  const other = (await C('GET', `/match/${m.id}/details`)).body;
  assert.deepEqual([other.homeScore, other.awayScore, other.sync.active], [1, 1, false]);
  assert.deepEqual(other.watch.mates.map((w) => [w.userId, w.mode, w.synced]), [[BOB, 'bar', true]]);
  assert.equal((await C('GET', '/matchday/26')).body.matches.find((x) => x.id === m.id).awayScore, 1);
  // Réglage à la main, borné ; retour au temps réel
  assert.equal((await B('PUT', '/tvsync', { delay: 99999 })).body.delay, 900);
  assert.equal((await B('PUT', '/tvsync', { delay: 10 })).body.delay, 10);
  assert.equal((await B('GET', `/match/${m.id}/details`)).body.awayScore, 1, '10 secondes de retard : le but est passé');
  assert.equal((await B('PUT', '/tvsync', { delay: 0 })).body.delay, 0);
  assert.equal((await B('GET', '/state')).body.user.tvDelay, 0);
  assert.equal((await B('DELETE', `/match/${m.id}/watch`)).status, 200);
});

test('stats de journée, médailles et statut : calculés à partir des pronos, fêtés une seule fois', async () => {
  const day = (await B('GET', '/daystats/25')).body;
  assert.equal(day.matchday, 25);
  assert.ok(day.posted >= 2 && day.matches === 9);
  assert.equal(day.coached, 1, 'le coaching de mi-temps de la J25 est compté');
  assert.equal((await B('GET', '/daystats/99')).status, 404);
  const peek = (await B('GET', '/awards?peek=1')).body;
  assert.deepEqual(peek.fresh, [], 'un coup d\'œil ne fête rien');
  const a = (await B('GET', '/awards')).body;
  const by = Object.fromEntries(a.medals.map((m) => [m.key, m]));
  assert.equal(a.medals.length, 24);
  assert.ok(by.first.tier === 1 && by.first.tierName === 'Débloquée');
  assert.ok(by.watch.value >= 1 && by.sync.tier === 1, 'le match regardé et calé compte');
  assert.ok(by.exact.value >= 1 && by.coaching.value >= 1);
  assert.ok(a.fresh.length >= 1 && a.fresh.length <= 3);
  assert.equal(a.status.stars, a.medals.reduce((n, m) => n + m.tier, 0));
  assert.ok(a.status.name && a.status.next && a.status.next.missing > 0);
  assert.deepEqual((await B('GET', '/awards')).body.fresh, [], 'déjà fêtées');
  // La vitrine d'un pote de clique est visible, pas celle d'un inconnu
  assert.equal((await C('GET', `/awards/of/${BOB}`)).body.status.name, a.status.name);
  const Z = client();
  await Z('POST', '/auth/register', { username: 'Zoé-solo', password: 'secret1' });
  assert.equal((await Z('GET', `/awards/of/${BOB}`)).status, 404);
  assert.equal((await Z('GET', '/awards')).body.status.name, 'Recrue');
});
