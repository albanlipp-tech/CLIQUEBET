'use strict';
// Joueurs de Ligue 1 : effectifs, lignes de match, agrégats, note, disponibilités, valeurs marchandes, API.
// Données figées (aucun appel réseau) : extraits réels d'un effectif, d'un résumé de match et de pages de valeurs.
process.env.DB_FILE = ':memory:';
process.env.SYNC = 'off';
process.env.PUSH = 'off';
process.env.DETAILS = 'off';
process.env.HIGHLIGHTS = 'off';
process.env.FAKE_NOW = '2026-12-23T12:00:00Z';
delete process.env.MARKET_VALUES;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sync = require('../server/sync');
const { get, all, run } = require('../server/db');
const P = require('../server/players-parse');
const players = require('../server/players');
const tm = require('../server/provider-transfermarkt');
const app = require('../server/index');

sync.upsertEvents(require('./fixtures/season-2026.json'));
const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
const ROSTER = JSON.parse(fx('players-roster.json'));
const SUMMARY = JSON.parse(fx('players-summary.json'));
const OM = get(`SELECT id FROM teams WHERE ext_id = '176'`).id, OL = get(`SELECT id FROM teams WHERE ext_id = '167'`).id;
const PSG = get(`SELECT id FROM teams WHERE ext_id = '160'`).id;
const MATCH = get(`SELECT * FROM matches WHERE ext_id = '401876368'`); // Lyon 1-2 Marseille, 14e journée
const pid = (name) => (get('SELECT id FROM players WHERE name = ?', name) || {}).id;

let base;
const server = app.listen(0);
test.before(async () => {
  await new Promise((r) => { if (server.listening) r(); else server.once('listening', r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());
function client() {
  let cookie = '';
  return async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'cliquebet', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}

test('effectif : lecture du flux (poste, cm, kg, nationalité en français)', () => {
  const list = P.rosterPlayers(ROSTER);
  assert.equal(list.length, 14);
  const gk = list.find((p) => p.name === 'Jeffrey de Lange');
  assert.deepEqual({ pos: gk.pos, num: gk.num, born: gk.born, height: gk.height, weight: gk.weight, nation: gk.nation, code: gk.nationCode },
    { pos: 'G', num: '1', born: '1998-04-01', height: 191, weight: 79, nation: 'Pays-Bas', code: 'NL' });
  assert.deepEqual([...new Set(list.map((p) => p.pos))].sort(), ['A', 'D', 'G', 'M']);
  assert.equal(P.nation('Ivory Coast').name, 'Côte d\'Ivoire');
  assert.equal(P.nation('England').name, 'Angleterre');
});

test('effectif : import, joueur transféré, joueur disparu marqué « parti » et jamais supprimé', () => {
  const list = P.rosterPlayers(ROSTER);
  const r = players.applyRoster(OM, list);
  assert.deepEqual({ n: r.n, added: r.added, gone: r.gone }, { n: 14, added: 14, gone: 0 });
  assert.equal(players.applyRoster(OM, list.slice(0, 5)).skipped, true, 'une liste tronquée ne touche à rien');
  assert.equal(get('SELECT COUNT(*) AS c FROM players WHERE team_id = ? AND gone = 0', OM).c, 14);
  // Un 15e joueur rejoint puis disparaît de la liste
  const extra = { ...list[0], ext: 'x-99', name: 'Joueur De Passage', num: '98' };
  players.applyRoster(OM, [...list, extra]);
  assert.equal(players.applyRoster(OM, list).gone, 1);
  assert.equal(get('SELECT gone FROM players WHERE ext_id = ?', 'x-99').gone, 1);
  // Transfert : le même joueur apparaît dans l'effectif d'un autre club
  const lyon = Array.from({ length: 11 }, (_, i) => ({ ...list[0], ext: `ol-${i}`, name: `Lyonnais ${i}`, num: String(50 + i) }));
  const moved = players.applyRoster(OL, [...lyon, extra]);
  assert.equal(moved.moved, 1);
  assert.deepEqual({ ...get('SELECT team_id, gone FROM players WHERE ext_id = ?', 'x-99') }, { team_id: OL, gone: 0 });
  run('DELETE FROM players WHERE ext_id LIKE ? OR ext_id = ?', 'ol-%', 'x-99');
});

test('résumé de match : une ligne par joueur, minutes, entrées et sorties', () => {
  const r = P.linesFromSummary(SUMMARY);
  assert.equal(r.final, true);
  assert.deepEqual(r.score, { h: 1, a: 2 });
  assert.equal(r.lines.length, 40);
  const by = (n) => r.lines.find((l) => l.name === n);
  assert.deepEqual({ ...by('Zachary Athekame'), ext: 0, teamExt: 0 }, { ...by('Zachary Athekame'), ext: 0, teamExt: 0, starter: true, minutes: 90, goals: 1, shots: 6, sot: 2, pos: 'M' });
  assert.deepEqual([by('Nicolás Tagliafico').outMin, by('Nicolás Tagliafico').minutes, by('Nicolás Tagliafico').yc], [59, 59, 1]);
  assert.deepEqual([by('Ruben Kluivert').starter, by('Ruben Kluivert').inMin, by('Ruben Kluivert').minutes], [false, 71, 19]);
  assert.equal(by('Steeve Kango').minutes, 0, 'remplaçant resté sur le banc');
  assert.deepEqual([by('Dominik Greif').pos, by('Dominik Greif').saves, by('Dominik Greif').conceded], ['G', 1, 2]);
});

test('note Cliquebet : barème documenté', () => {
  const l = (o) => ({ minutes: 90, goals: 0, pens: 0, assists: 0, sot: 0, foulsC: 0, foulsS: 0, yc: 0, rc: 0, og: 0, saves: 0, conceded: 1, gf: 1, ga: 1, ...o });
  assert.equal(P.rate(l({}), 'A'), 6, 'base 6,0');
  assert.equal(P.rate(l({ goals: 1, sot: 2, gf: 2, ga: 1 }), 'A'), 7.6, '+1 but, +0,3 pour 2 tirs cadrés, +0,3 victoire');
  assert.equal(P.rate(l({ goals: 1, pens: 1 }), 'A'), 6.7, 'un penalty vaut 0,7');
  assert.equal(P.rate(l({ assists: 1, yc: 1 }), 'M'), 6.4);
  assert.equal(P.rate(l({ rc: 1, gf: 0, ga: 2, conceded: 2 }), 'D'), 4, 'rouge −1,5, défaite −0,3, 2e but encaissé −0,2');
  assert.equal(P.rate(l({ saves: 4, conceded: 0, gf: 1, ga: 0 }), 'G'), 8.1, 'gardien : 4 arrêts, sans encaisser, victoire');
  assert.equal(P.rate(l({ minutes: 10, sot: 2 }), 'A'), 6.2, 'entrée courte sans but : écart divisé par deux');
  assert.equal(P.rate(l({ goals: 5, assists: 3, sot: 6, gf: 8, ga: 0 }), 'A'), 10, 'plafonnée à 10');
  assert.equal(P.rate(l({ minutes: 0 }), 'A'), null, 'pas entré en jeu : pas de note');
});

test('feuille de match enregistrée : lignes, joueurs inconnus créés, relance sans doublon', () => {
  const r = players.recordMatch(MATCH, P.linesFromSummary(SUMMARY));
  assert.deepEqual(r, { n: 40, final: true });
  assert.equal(players.recordMatch(MATCH, P.linesFromSummary(SUMMARY)).n, 40);
  assert.equal(get('SELECT COUNT(*) AS c FROM player_matches WHERE match_id = ?', MATCH.id).c, 40);
  const g = get('SELECT pm.* FROM player_matches pm WHERE pm.player_id = ? AND pm.match_id = ?', pid('Amine Gouiri'), MATCH.id);
  assert.equal(g.team_id, OM);
  assert.equal(g.home, 0);
  assert.deepEqual([g.gf, g.ga], [2, 1]);
  assert.ok(g.rating >= 3 && g.rating <= 10);
  assert.ok(pid('Dominik Greif'), 'joueur absent des effectifs connus : créé depuis la feuille');
  assert.equal(players.pendingMatches(500).some((m) => m.id === MATCH.id), false, 'ce match n\'est plus à rattraper');
  assert.equal(players.pendingMatches(500).length, 125);
});

// Saison de test : on fabrique des lignes pour une vingtaine d'attaquants sur les 5 derniers matchs du Paris SG afin d'éprouver agrégats, centiles et dérivés.
function seedSeason() {
  const ms = all(`SELECT * FROM matches WHERE status = 'finished' AND (home_id = ? OR away_id = ?) ORDER BY kickoff DESC LIMIT 5`, PSG, PSG).reverse();
  const mk = (name, o) => ({ ext: `t-${name}`, name, side: 'h', teamExt: '160', num: null, pos: 'A', fine: 'Avant-centre', starter: true, inMin: null, outMin: null, minutes: 90,
    goals: 0, pens: 0, assists: 0, shots: 2, sot: 1, foulsC: 1, foulsS: 1, offsides: 0, yc: 0, rc: 0, og: 0, saves: 0, conceded: 1, gf: 1, ga: 1, ...o });
  ms.forEach((m, i) => {
    const lines = [];
    for (let k = 0; k < 20; k++) lines.push(mk(`Attaquant ${k}`, { goals: k === 0 ? 2 : k < 5 ? 1 : 0, shots: 2 + (k % 4), sot: 1 + (k % 2) }));
    lines.push(mk('Averti', { yc: i >= 3 ? 1 : 0 }));                 // jaunes aux 2 derniers matchs de la série
    lines.push(mk('Expulse', { rc: i === 4 ? 1 : 0, minutes: i === 4 ? 30 : 90 }));
    if (i < 3) lines.push(mk('Disparu', {}));                          // sur la feuille puis absent 2 matchs
    lines.push(mk('Joker', { starter: false, inMin: 80, minutes: 10 }));
    const side = m.home_id === PSG ? 'h' : 'a';
    players.recordMatch(m, { final: true, minute: 90, score: { h: 1, a: 1 }, home: null, away: null, lines: lines.map((l) => ({ ...l, side })) });
  });
  for (const n of ['Averti', 'Expulse', 'Disparu', 'Joker', ...Array.from({ length: 20 }, (_, k) => `Attaquant ${k}`)]) run('UPDATE players SET in_roster = 1, gone = 0, pos = ? WHERE name = ?', 'A', n);
  return ms;
}

test('agrégats, par 90 minutes, rangs et centiles par poste avec seuil de minutes', () => {
  seedSeason();
  const S = players.snapshot();
  assert.ok(S.threshold >= 90);
  const s = players.sheet(pid('Attaquant 0'));
  assert.deepEqual({ apps: s.totals.apps, starts: s.totals.starts, minutes: s.totals.minutes, goals: s.totals.goals, g90: s.totals.g90 }, { apps: 5, starts: 5, minutes: 450, goals: 10, g90: 2 });
  assert.equal(s.eligible, true);
  const g = s.ranks.find((r) => r.key === 'g90');
  assert.equal(g.rank, 1);
  assert.ok(g.of >= 20 && g.pct >= 95, 'meilleur buteur du poste : dernier centile');
  const mid = players.sheet(pid('Attaquant 12')).ranks.find((r) => r.key === 'g90');
  assert.ok(mid.rank > 5 && mid.pct < 60);
  const joker = players.sheet(pid('Joker'));
  assert.equal(joker.eligible, false, 'sous le seuil de minutes : pas de classement');
  assert.equal(joker.ranks.every((r) => r.rank == null), true);
  assert.equal(s.curve.length, 5);
  assert.equal(s.curve[4].cum, 10);
  assert.equal(s.form.length, 5);
  assert.equal(s.split.home.apps + s.split.away.apps, 5);
  assert.ok(s.scout.plus.some((t) => /Finisseur efficace|Menace constante/.test(t)), 'profil scout : point fort de buteur');
  assert.ok(s.similar.length >= 1 && s.similar.every((o) => o.pos === 'A'));
});

test('dérivés des feuilles de match : hors groupe, rouge au dernier match, sous la menace', () => {
  assert.deepEqual(players.yellowWatch([1, 2, 3], new Map([[2, { yc: 1 }], [3, { yc: 1 }]])), { suspended: false, count: 2 });
  assert.deepEqual(players.yellowWatch([1, 2, 3], new Map([[1, { yc: 1 }], [2, { yc: 1 }], [3, { yc: 1 }]])), { suspended: true, count: 0 });
  const far = Array.from({ length: 12 }, (_, i) => i + 1);
  assert.deepEqual(players.yellowWatch(far, new Map([[1, { yc: 1 }], [12, { yc: 1 }]])), { suspended: false, count: 1 }, 'un jaune vieux de plus de 10 matchs ne compte plus');
  const st = (n) => players.sheet(pid(n)).status;
  assert.deepEqual({ kind: st('Expulse').kind, est: st('Expulse').est }, { kind: 'suspendu', est: true });
  assert.match(st('Expulse').reason, /Carton rouge/);
  assert.deepEqual({ kind: st('Averti').kind, est: st('Averti').est }, { kind: 'menace', est: true });
  assert.deepEqual({ kind: st('Disparu').kind, n: st('Disparu').n }, { kind: 'hors', n: 2 });
  assert.equal(st('Attaquant 3'), null, 'joueur disponible : aucun statut');
  const t = players.teamStatus(PSG);
  assert.ok(t.out.some((x) => x.name === 'Disparu' && x.est === true));
  assert.deepEqual(t.suspended.map((x) => [x.name, x.est]), [['Expulse', true]], 'une suspension déduite est toujours présentée comme une estimation');
  assert.ok(t.threat.some((x) => x.name === 'Averti'));
  assert.equal(t.official, false);
  assert.match(t.summary, /absent|Aucun absent/);
  assert.equal(t.form.length, 5);
});

test('valeurs marchandes : lecture de la page figée, montants et dates', () => {
  assert.equal(tm.parseValue('4,00 mio. €'), 4000000);
  assert.equal(tm.parseValue('200 k. €'), 200000);
  assert.equal(tm.parseValue('50 k. €'), 50000);
  assert.equal(tm.parseValue('-'), null);
  assert.equal(tm.parseFrDate('25 sept. 2026'), '2026-09-25');
  assert.equal(tm.parseFrDate('1er mars 2027'), '2027-03-01');
  assert.equal(tm.parseFrDate('?'), null);
  const html = fx('tm-squad.html');
  assert.equal(tm.isClubPage(html, 'marseille'), true);
  assert.equal(tm.isClubPage('<title>Human Verification</title>', 'marseille'), false, 'page de contrôle : refusée, rien n\'est lu');
  const sq = tm.parseSquad(html);
  assert.equal(sq.length, 6);
  assert.deepEqual(sq[0], { tmId: '315253', name: 'Jeffrey de Lange', num: '1', born: '1998-04-01', value: 4000000, prev: 2500000, url: 'https://www.transfermarkt.fr/jeffrey-de-lange/profil/spieler/315253' });
  assert.equal(sq.find((p) => p.name === 'Jelle Van Neck').value, null, 'pas de valeur publiée : rien');
  assert.equal(tm.enabled(), false, 'fournisseur désactivé par défaut');
});

test('valeurs marchandes : rapprochement sûr, jamais de valeur inventée', () => {
  const sq = tm.parseSquad(fx('tm-squad.html'));
  const intrus = { tmId: '1', name: 'Inconnu Total', num: '77', born: '1990-01-01', value: 9000000, prev: null, url: 'https://www.transfermarkt.fr/x/profil/spieler/1' };
  const r = players.applyValues(OM, [...sq, intrus], { date: '2026-12-20' });
  assert.deepEqual({ read: r.read, matched: r.matched, valued: r.valued, unmatched: r.unmatched }, { read: 7, matched: 6, valued: 5, unmatched: ['Inconnu Total'] });
  const g = get('SELECT market_value, market_prev, market_value_at, market_source, market_url, tm_id FROM players WHERE id = ?', pid('Amine Gouiri'));
  assert.deepEqual({ ...g }, { market_value: 40000000, market_prev: 30000000, market_value_at: '2026-12-20', market_source: 'Transfermarkt', market_url: 'https://www.transfermarkt.fr/amine-gouiri/profil/spieler/418659', tm_id: '418659' });
  assert.equal(get('SELECT market_value FROM players WHERE id = ?', pid('Jelle Van Neck')).market_value, null);
  // Homonymes dans le même club : ambigu, donc personne ne reçoit la valeur
  const twins = tm.matchPlayers([{ tmId: '9', name: 'Jean Dupont', born: null, num: null }], [{ id: 1, name: 'Jean Dupont' }, { id: 2, name: 'Jean Dupont' }]);
  assert.equal(twins.pairs.length, 0);
  // Nom abrégé confirmé par la date de naissance
  const short = tm.matchPlayers([{ tmId: '8', name: 'Abner Vinícius', born: '2000-05-27', num: '16' }], [{ id: 3, name: 'Abner', born: '2000-05-27', num: '16' }, { id: 4, name: 'Abner Silva', born: '1999-01-01', num: '5' }]);
  assert.deepEqual(short.pairs.map((p) => p[1].id), [3]);
  // Deuxième relevé : l'historique s'allonge, la valeur précédente suit
  players.setValue(pid('Amine Gouiri'), 42000000, { date: '2026-12-27', source: 'Transfermarkt' });
  const s = players.sheet(pid('Amine Gouiri'));
  assert.deepEqual(s.values, [{ date: '2026-12-20', value: 40000000 }, { date: '2026-12-27', value: 42000000 }].map((v) => Object.assign(Object.create(null), v)));
  assert.deepEqual([s.player.value, s.player.valuePrev], [42000000, 40000000]);
});

test('blessures et suspensions : lecture de la page figée et statuts officiels', () => {
  const html = fx('tm-absences.html');
  const a = tm.parseAbsences(html);
  assert.equal(a.absences.length, 3);
  assert.deepEqual(a.absences[1], { tmId: '238626', name: 'Laurent Abergel', kind: 'blesse', group: 'Blessures', reason: 'Rupture du ligament croisé', since: '2026-08-08', until: null, untilText: null, missed: 15, url: 'https://www.transfermarkt.fr/laurent-abergel/profil/spieler/238626' });
  assert.deepEqual(a.risks.map((r) => [r.name, r.yellows, r.apps]), [['Elye Wahi', 4, 13], ['Youssouf Ndayishimiye', 4, 14]]);
  const susp = tm.parseAbsences(`<table class="items"><tbody><tr><td class="extrarow bg_blau_20 hauptlink" colspan="6">Suspensions</td></tr>
    <tr class="odd"><td><table class="inline-table"><tr><td class="hauptlink"><a title="X" href="/jean-test/profil/spieler/42">Jean Test</a></td></tr><tr><td>Milieu</td></tr></table></td>
    <td class="zentriert">25</td><td class="links hauptlink">Carton rouge</td><td class="zentriert">13 déc. 2026</td><td class="zentriert">3 janv. 2027</td><td class="zentriert">1</td></tr></tbody></table>`);
  assert.deepEqual({ kind: susp.absences[0].kind, until: susp.absences[0].until, missed: susp.absences[0].missed }, { kind: 'suspendu', until: '2027-01-03', missed: 1 });
  // Page d'un autre club appliquée à Marseille : aucun nom ne correspond, aucun statut n'est créé
  const none = players.applyAbsences(OM, a);
  assert.deepEqual({ absences: none.absences, risks: none.risks, unmatched: none.unmatched.length }, { absences: 0, risks: 0, unmatched: 5 });
  const r = players.applyAbsences(OM, { absences: [{ tmId: '328609', name: 'Derek Cornelius', kind: 'blesse', reason: 'Blessure à la hanche', since: '2026-09-25', until: '2027-01-04', untilText: null, missed: 16, url: 'https://www.transfermarkt.fr/derek-cornelius/profil/spieler/328609' }], risks: [{ tmId: '167799', name: 'Pierre-Emile Højbjerg', yellows: 4, apps: 13, url: 'https://www.transfermarkt.fr/x/profil/spieler/167799' }] });
  assert.deepEqual({ absences: r.absences, risks: r.risks }, { absences: 1, risks: 1 });
  const st = players.sheet(pid('Derek Cornelius')).status;
  assert.deepEqual({ kind: st.kind, est: st.est, source: st.source, until: st.until, missed: st.missed }, { kind: 'blesse', est: false, source: 'Transfermarkt', until: '2027-01-04', missed: 16 });
  const t = players.teamStatus(OM);
  assert.ok(t.injured.some((x) => x.name === 'Derek Cornelius' && x.est === false));
  assert.equal(t.official, true);
  assert.match(t.summary, /absent/);
  // Saisie manuelle par l'admin : prioritaire, puis retirée
  players.setStatus(pid('Amine Gouiri'), { kind: 'incertain', reason: 'Coup à l\'entraînement' });
  assert.equal(players.sheet(pid('Amine Gouiri')).status.kind, 'incertain');
  players.setStatus(pid('Amine Gouiri'), { kind: null });
  assert.notEqual((players.sheet(pid('Amine Gouiri')).status || {}).kind, 'incertain');
  assert.throws(() => players.setStatus(pid('Amine Gouiri'), { kind: 'menace' }), /Statut inconnu/);
});

test('import manuel « nom;club;valeur » : montants lus, noms inconnus laissés de côté', () => {
  const r = players.importValues('nom;club;valeur\nTimothy Weah;Marseille;12 M\nNayef Aguerd;OM;18,5 M€\nAmine Harit;Marseille;9000000\nJoueur Fantôme;Marseille;5 M\nIgor Paixão;Club Inconnu;30 M\nEmerson;Marseille;abc', { date: '2026-12-22' });
  assert.equal(r.updated, 3);
  assert.deepEqual(r.unmatched, ['Joueur Fantôme', 'Igor Paixão', 'Emerson']);
  assert.equal(get('SELECT market_value FROM players WHERE id = ?', pid('Nayef Aguerd')).market_value, 18500000);
  assert.equal(get('SELECT market_source FROM players WHERE id = ?', pid('Timothy Weah')).market_source, 'Saisie manuelle');
});

test('contexte du coach IA : joueurs en forme et absents des deux équipes', () => {
  const txt = players.coachLines(15);
  assert.match(txt, /## Joueurs — forme et absences/);
  assert.match(txt, /Marseille — en forme/);
  assert.match(txt, /Derek Cornelius \(blessé/);
  assert.equal(players.coachLines(99), '');
});

test('API : connexion obligatoire, annuaire, recherche, fiche, effectif, état de forme, admin', async () => {
  const anon = client(), A = client(), B = client();
  assert.equal((await anon('GET', '/l1/players')).status, 401);
  assert.equal((await anon('GET', `/l1/players/${pid('Amine Gouiri')}`)).status, 401);
  assert.equal((await A('POST', '/auth/register', { username: 'Alice', password: 'secret1' })).status, 200); // 1re inscrite : admin
  assert.equal((await B('POST', '/auth/register', { username: 'Bob', password: 'secret2' })).status, 200);

  const dir = (await B('GET', '/l1/players?sort=goals&tops=1')).body;
  assert.ok(dir.total >= 40);
  assert.equal(dir.items[0].name, 'Attaquant 0');
  assert.equal(dir.tops.goals[0].name, 'Attaquant 0');
  assert.ok(dir.tops.value[0].value >= dir.tops.value[1].value);
  const q = (await B('GET', '/l1/players?q=hojbjerg')).body;
  assert.deepEqual(q.items.map((p) => p.name), ['Pierre-Emile Højbjerg'], 'recherche sans accent ni casse');
  const gk = (await B('GET', `/l1/players?team=${OM}&pos=G&sort=minutes`)).body;
  assert.deepEqual(gk.items.map((p) => p.name).sort(), ['Jeffrey de Lange', 'Jelle Van Neck', 'Théo Vermot']);
  const page = (await B('GET', '/l1/players?limit=5&offset=5')).body;
  assert.equal(page.items.length, 5);
  assert.equal(page.offset, 5);

  const s = (await B('GET', `/l1/players/${pid('Jeffrey de Lange')}`)).body;
  assert.equal(s.player.posName, 'Gardien');
  assert.equal(s.totals.apps, 1);
  assert.ok(s.log.length === 1 && s.log[0].sv >= 0 && s.log[0].r != null);
  const none = (await B('GET', `/l1/players/${pid('Jelle Van Neck')}`)).body;
  assert.equal(none.totals.apps, 0);
  assert.match(none.scout.watch.join(' '), /Pas encore de temps de jeu/);
  assert.equal((await B('GET', '/l1/players/999999')).status, 404);

  const sq = (await B('GET', `/l1/teams/${OM}/squad`)).body;
  assert.equal(sq.G.length, 3);
  assert.ok(sq.value > 0 && sq.count >= 14);
  const st = (await B('GET', `/l1/teams/${OM}/status`)).body;
  assert.ok(st.injured.length >= 1 && typeof st.summary === 'string');
  const mp = (await B('GET', `/l1/match/${MATCH.id}/players`)).body;
  assert.equal(mp.players.length, 40);
  assert.ok(mp.players.every((p) => p.id && (p.side === 'h' || p.side === 'a')));

  // Admin uniquement
  assert.equal((await B('PUT', `/admin/l1/players/${pid('Théo Vermot')}/value`, { value: 300000 })).status, 403);
  assert.equal((await A('PUT', `/admin/l1/players/${pid('Théo Vermot')}/value`, { value: 300000 })).status, 200);
  assert.equal((await B('GET', `/l1/players/${pid('Théo Vermot')}`)).body.player.value, 300000, 'le cache suit la modification');
  assert.equal((await A('PUT', `/admin/l1/players/${pid('Théo Vermot')}/value`, { value: -5 })).status, 400);
  assert.equal((await A('PUT', `/admin/l1/players/${pid('Théo Vermot')}/status`, { kind: 'suspendu', reason: 'Accumulation', until: '2027-01-03' })).status, 200);
  assert.equal((await B('GET', `/l1/players/${pid('Théo Vermot')}`)).body.status.kind, 'suspendu');
  const imp = (await A('POST', '/admin/l1/values/import', { text: 'Tochukwu Nnadi;Marseille;7 M' })).body;
  assert.deepEqual(imp, { updated: 1, unmatched: [] });
  const ov = (await A('GET', '/admin/l1/overview')).body;
  assert.ok(ov.players > 0 && ov.lines > 0 && ov.provider === null);
});

// --- Scout : palettes tactiques ---------------------------------------------------------------------------------
const tactics = require('../server/tactics');
const xi = (...fines) => fines.map((fine, i) => ({ fine, pos: null, n: i }));

test('palette tactique : le système se lit dans les postes occupés', () => {
  const back4 = ['Gardien', 'Latéral gauche', 'Défenseur central gauche', 'Défenseur central droit', 'Latéral droit'];
  assert.equal(tactics.layout(xi(...back4, 'Milieu gauche', 'Milieu droit', 'Milieu offensif gauche', 'Milieu offensif', 'Milieu offensif droit', 'Avant-centre')).formation, '4-2-3-1');
  assert.equal(tactics.layout(xi(...back4, 'Milieu gauche', 'Milieu axial gauche', 'Milieu axial droit', 'Milieu droit', 'Attaquant axe gauche', 'Attaquant axe droit')).formation, '4-4-2');
  assert.equal(tactics.layout(xi(...back4, 'Milieu défensif', 'Milieu axial gauche', 'Milieu axial droit', 'Ailier gauche', 'Avant-centre', 'Ailier droit')).formation, '4-1-2-3');
  assert.equal(tactics.layout(xi('Gardien', 'Défenseur central gauche', 'Défenseur central', 'Défenseur central droit', 'Piston gauche', 'Milieu axial gauche', 'Milieu axial', 'Milieu axial droit', 'Piston droit', 'Attaquant axe gauche', 'Attaquant axe droit')).formation, '3-5-2');
});

test('palette tactique : onze joueurs dans le terrain, de gauche à droite, sans chevauchement', () => {
  const lay = tactics.layout(xi('Avant-centre', 'Milieu offensif droit', 'Latéral droit', 'Gardien', 'Milieu droit', 'Défenseur central droit', 'Milieu offensif', 'Défenseur central gauche', 'Milieu gauche', 'Latéral gauche', 'Milieu offensif gauche'));
  assert.equal(lay.players.length, 11);
  for (const p of lay.players) assert.ok(p.x >= 8 && p.x <= 92 && p.y >= 8 && p.y <= 94, `${p.fine} hors du terrain`);
  const at = (fine) => lay.players.find((p) => p.fine === fine);
  assert.ok(at('Latéral gauche').x < at('Défenseur central gauche').x && at('Défenseur central gauche').x < at('Défenseur central droit').x && at('Défenseur central droit').x < at('Latéral droit').x);
  assert.ok(at('Gardien').y > at('Défenseur central droit').y && at('Défenseur central droit').y > at('Milieu droit').y && at('Milieu droit').y > at('Milieu offensif').y && at('Milieu offensif').y > at('Avant-centre').y);
  for (const a of lay.players) for (const b of lay.players) if (a !== b) assert.ok(Math.abs(a.x - b.x) >= 18 || Math.abs(a.y - b.y) >= 12, `${a.fine} et ${b.fine} se chevauchent`);
  // Poste inconnu : le joueur est rangé selon sa ligne (D, M, A), jamais perdu
  const odd = tactics.layout([{ fine: 'Gardien' }, { fine: null, pos: 'D' }, { fine: 'Poste exotique', pos: 'A' }]);
  assert.equal(odd.players.length, 3);
  assert.equal(odd.formation, '1-1');
});

test('palette tactique d\'un club : dernier onze, onze type, systèmes utilisés', async () => {
  const A = client();
  assert.equal((await client()('GET', `/l1/teams/${OM}/board`)).status, 401);
  assert.equal((await A('POST', '/auth/login', { username: 'Alice', password: 'secret1' })).status, 200);
  const b = (await A('GET', `/l1/teams/${OM}/board`)).body;
  assert.equal(b.n, 1);
  assert.deepEqual(b.formations, [{ f: '4-2-3-1', n: 1 }]);
  assert.deepEqual({ matchId: b.last.matchId, home: b.last.home, gf: b.last.gf, ga: b.last.ga, oppId: b.last.oppId }, { matchId: MATCH.id, home: false, gf: 2, ga: 1, oppId: OL });
  assert.equal(b.last.players.length, 11);
  const gk = b.last.players.find((p) => p.role === 'Gardien');
  assert.deepEqual({ name: gk.name, full: gk.full, num: gk.num, x: gk.x, y: gk.y }, { name: 'Lange', full: 'Jeffrey de Lange', num: '1', x: 50, y: 91 });
  assert.equal(b.last.players.find((p) => p.full === 'Amine Gouiri').role, 'Avant-centre');
  assert.equal(b.typical.formation, '4-2-3-1');
  assert.equal(b.typical.players.length, 11);
  assert.equal(new Set(b.typical.players.map((p) => p.id)).size, 11, 'un joueur n\'occupe qu\'un poste');
  assert.ok(b.typical.players.every((p) => !p.left), 'le onze type ne garde que des joueurs encore au club');
  // Club sans feuille de match : palette vide, pas d'erreur ; club inconnu : 404
  const quiet = get('SELECT id FROM teams WHERE id NOT IN (SELECT DISTINCT team_id FROM player_matches) LIMIT 1').id;
  const none = (await A('GET', `/l1/teams/${quiet}/board`)).body;
  assert.deepEqual({ n: none.n, last: none.last, typical: none.typical }, { n: 0, last: null, typical: null });
  assert.equal((await A('GET', '/l1/teams/99999/board')).status, 404);
});
