'use strict';
// Base de démonstration : la vraie saison (données figées) + une clique fictive qui joue depuis la 1re journée.
//   DATA_DIR=./demo node scripts/seed-demo.js          -> 14 journées jouées, la 15e à pronostiquer
//   DATA_DIR=./demo node scripts/seed-demo.js --live   -> en plus : la 15e journée est en cours (un match en direct)
// Tous les comptes ont le mot de passe « cliquebet ». Ne jamais lancer sur une base réelle.
process.env.SYNC = 'off'; process.env.PUSH = 'off';
if (!process.env.DATA_DIR && !process.env.DB_FILE) { console.error('DATA_DIR requis (dossier de démo).'); process.exit(1); }
const LIVE = process.argv.includes('--live');
const { db, get, all, run, setSetting } = require('../server/db');
const auth = require('../server/auth');
const sync = require('../server/sync');
const scorer = require('../server/scorer');
const game = require('../server/game');
const { setNow } = require('../server/time');

let seed = 20261223;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pickOf = (arr) => arr[Math.floor(rnd() * arr.length)];
const COMMON = [[1, 0], [2, 1], [1, 1], [2, 0], [0, 0], [0, 1], [1, 2], [3, 1], [2, 2], [0, 2], [3, 0], [1, 3]];

(async () => {
  if (get('SELECT COUNT(*) AS c FROM users').c) { console.error('Cette base contient déjà des comptes.'); process.exit(1); }
  sync.upsertEvents(require('../test/fixtures/season-2026.json'));
  sync.ensureDefaults();
  run('UPDATE matches SET scored_sig = NULL');
  const d = require('../test/fixtures/details.json');
  const lm = get(`SELECT id FROM matches WHERE ext_id = '401876368'`);
  if (lm) run('INSERT OR REPLACE INTO match_details(match_id, fetched_at, final, data) VALUES(?,?,1,?)', lm.id, Date.now(), JSON.stringify(d));

  const hash = await auth.hashPassword('cliquebet');
  const t0 = '2026-08-10T18:00:00.000Z';
  // [pseudo, emoji, flair] : le flair règle la qualité des pronos
  const clique = [['Max', '🦁', 0.34], ['Inès', '🦊', 0.38], ['Karim', '🐺', 0.30], ['Léa', '🦄', 0.27], ['Tom', '🐻', 0.22], ['Sofiane', '🦅', 0.18]];
  const bureau = [['Chloé', '🐼', 0.31], ['Hugo', '🐯', 0.25], ['Nadia', '🦉', 0.29]];
  const others = ['Bastien', 'Yanis', 'Camille', 'Jules', 'Manon', 'Rayan', 'Louise', 'Enzo', 'Sarah', 'Mehdi', 'Clara', 'Lucas', 'Emma', 'Adam', 'Jade', 'Noah', 'Lina', 'Théo', 'Zoé', 'Malik', 'Anaïs', 'Paul', 'Aya', 'Victor', 'Romane', 'Ilyes', 'Margot', 'Axel', 'Salomé', 'Nolan']
    .map((n, i) => [n, ['⚽', '🔥', '🎯', '🍀', '👑', '🚀'][i % 6], 0.16 + rnd() * 0.24]);
  const users = [];
  [...clique, ...bureau, ...others].forEach(([name, emoji, skill], i) => {
    const id = Number(run('INSERT INTO users(username, username_lc, pass_hash, is_admin, emoji, created_at) VALUES(?,?,?,?,?,?)', name, name.toLowerCase(), hash, i === 0 ? 1 : 0, emoji, t0).lastInsertRowid);
    run('INSERT INTO user_scores(user_id) VALUES(?)', id);
    users.push({ id, name, skill });
  });
  const coachId = game.ensureCoach();
  users.push({ id: coachId, name: 'Le Coach', skill: 0.33, bot: true });
  const byName = (n) => users.find((u) => u.name === n);

  const league = (name, code, owner, members, prize, forfeit) => {
    const id = Number(run('INSERT INTO leagues(name, code, owner_id, prize, forfeit, pot_target, created_at) VALUES(?,?,?,?,?,70,?)', name, code, byName(owner).id, prize, forfeit, t0).lastInsertRowid);
    members.forEach((n, i) => run('INSERT INTO league_members(league_id, user_id, joined_at, invited_by) VALUES(?,?,?,?)', id, byName(n).id, t0, i ? byName(i > 2 ? members[1] : owner).id : null));
    return id;
  };
  const L1 = league('Les Potes du Dimanche', 'POTES7', 'Max', clique.map((c) => c[0]), 'Le maillot de son club, floqué', 'Il paie sa tournée et porte le maillot du rival');
  league('Bureau 4e étage', 'BURO4E', 'Chloé', ['Chloé', 'Max', 'Hugo', 'Nadia'], 'Un resto offert par les trois autres', '');
  const wish = { Max: 'Maillot de foot floqué', 'Inès': 'Carte cadeau Amazon', Karim: 'Maillot de foot floqué', 'Léa': 'Places de match', Tom: 'Restaurant entre potes' };
  const paid = { Max: 2, 'Inès': 2, Karim: 1, 'Léa': 1 };
  for (const n of Object.keys(wish)) run('UPDATE league_members SET wish = ?, paid = ? WHERE league_id = ? AND user_id = ?', wish[n], paid[n] || 0, L1, byName(n).id);

  // Pronos : chaque joueur « sent » plus ou moins bien le résultat
  const insP = db.prepare('INSERT INTO predictions(user_id, match_id, home, away, bonus, malus, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)');
  const counts = new Map();
  const guess = (m, skill) => {
    const r = rnd();
    if (m.home_score != null && r < skill * 0.07) return [m.home_score, m.away_score];
    if (m.home_score != null && r < skill * 0.95) { // bon résultat, score voisin
      const diff = Math.sign(m.home_score - m.away_score);
      const pool = COMMON.filter(([h, a]) => Math.sign(h - a) === diff);
      return pickOf(pool);
    }
    return pickOf(COMMON);
  };
  const lastDay = LIVE ? 15 : 14;
  const liveIds = new Set();
  if (LIVE) {
    const j15 = all('SELECT * FROM matches WHERE matchday = 15 ORDER BY kickoff, id');
    setNow(new Date(Date.parse(j15[0].kickoff) + 38 * 60e3).toISOString());
    run(`UPDATE matches SET status = 'live', home_score = 1, away_score = 0, clock = '38''', manual = 1 WHERE id = ?`, j15[0].id);
    liveIds.add(j15[0].id);
    console.log(`Mode direct : lance le serveur avec FAKE_NOW=${new Date(Date.parse(j15[0].kickoff) + 38 * 60e3).toISOString()}`);
  }
  db.exec('BEGIN');
  for (let md = 1; md <= lastDay; md++) {
    const ms = all('SELECT * FROM matches WHERE matchday = ? ORDER BY kickoff, id', md);
    for (const u of users) {
      if (u.bot && md === 15 && !LIVE) continue;
      const skip = !u.bot && rnd() < 0.04 ? Math.floor(rnd() * ms.length) : -1; // un oubli de temps en temps
      const bonus = new Set(u.bot ? [] : [Math.floor(rnd() * ms.length), Math.floor(rnd() * ms.length)]);
      const malus = u.bot || rnd() < 0.45 ? -1 : Math.floor(rnd() * ms.length);
      ms.forEach((m, i) => {
        if (i === skip || (u.bot && md === 15 && !liveIds.has(m.id))) return;
        const [h, a] = guess(m, u.skill);
        insP.run(u.id, m.id, h, a, bonus.has(i) ? 1 : 0, i === malus && !bonus.has(i) ? 1 : 0, m.kickoff, m.kickoff);
        const k = `${m.id}:${h}:${a}`; counts.set(k, (counts.get(k) || 0) + 1);
      });
    }
  }
  // Journée à venir : Max n'a encore rien posé, les autres ont commencé
  if (!LIVE) {
    const ms = all('SELECT * FROM matches WHERE matchday = 15 ORDER BY kickoff, id');
    for (const u of users.filter((x) => !x.bot && x.name !== 'Max')) ms.forEach((m, i) => {
      if (rnd() < 0.25) return;
      const [h, a] = pickOf(COMMON);
      insP.run(u.id, m.id, h, a, i === 0 ? 1 : 0, i === 3 ? 1 : 0, t0, t0);
      const k = `${m.id}:${h}:${a}`; counts.set(k, (counts.get(k) || 0) + 1);
    });
  }
  counts.forEach((n, k) => { const [m, h, a] = k.split(':').map(Number); run('INSERT INTO pred_counts(match_id, home, away, n) VALUES(?,?,?,?)', m, h, a, n); });
  db.exec('COMMIT');
  // Clubs de cœur : bonus supporter et derbys dans la clique
  const fav = { Max: 'OM', 'Inès': 'PSG', Karim: 'OL', 'Léa': 'RCL', Tom: 'OM', Sofiane: 'PSG', 'Chloé': 'LOSC', Hugo: 'OL' };
  for (const [n, abbr] of Object.entries(fav)) {
    const t = get('SELECT id FROM teams WHERE abbr = ?', abbr);
    if (!t) continue;
    run('UPDATE users SET fav_team = ?, fav_at = ? WHERE id = ?', t.id, t0, byName(n).id);
    run('UPDATE predictions SET fan = 1 WHERE user_id = ? AND match_id IN (SELECT id FROM matches WHERE home_id = ? OR away_id = ?)', byName(n).id, t.id, t.id);
  }
  await scorer.run();
  // Paris de potes : une ardoise déjà bien remplie + un défi en attente pour Max
  {
    require('../server/wagers');
    const mk = (from, to, scope, match, md, emoji, stake, status, sf, st, settled, deadline) => run(
      `INSERT INTO wagers(league_id, from_id, to_id, scope, match_id, matchday, emoji, stake, status, winner_id, score_from, score_to, settled, deadline, created_at, resolved_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      L1, byName(from).id, byName(to).id, scope, match, md, emoji, stake, status, status === 'won' ? byName(sf > st ? from : to).id : null, sf, st, settled, deadline, t0, status === 'won' ? deadline : null);
    const m14 = all('SELECT id, kickoff FROM matches WHERE matchday = 14 ORDER BY kickoff');
    const m13 = all('SELECT id, kickoff FROM matches WHERE matchday = 13 ORDER BY kickoff');
    const m15 = all('SELECT id, kickoff FROM matches WHERE matchday = 15 ORDER BY kickoff');
    mk('Tom', 'Max', 'match', m14[m14.length - 1].id, 14, '🍺', 'Une bière', 'accepted', null, null, 0, m14[m14.length - 1].kickoff);
    mk('Max', 'Karim', 'day', null, 14, '🥙', 'Un kebab', 'accepted', null, null, 0, m14[0].kickoff);
    mk('Inès', 'Sofiane', 'match', m13[2].id, 13, '🥐', 'Les croissants', 'accepted', null, null, 0, m13[2].kickoff);
    mk('Léa', 'Tom', 'day', null, 13, '🍺', 'Une bière', 'accepted', null, null, 0, m13[0].kickoff);
    mk('Tom', 'Max', 'match', m15[0].id, 15, '🍺', 'Une bière', 'pending', null, null, 0, m15[0].kickoff);
    mk('Max', 'Inès', 'day', null, 15, '🍽️', 'Un repas', 'accepted', null, null, 0, m15[0].kickoff);
    // Les paris passés sont réglés par le vrai moteur (scores réels), puis une dette est marquée réglée
    require('../server/wagers').resolveDue();
    run(`UPDATE wagers SET settled = 1 WHERE id = (SELECT MIN(id) FROM wagers WHERE status = 'won' AND matchday = 13)`);
  }

  // Paris de saison (verrouillés depuis le début de saison)
  setSetting('season_lock', '2026-08-14T18:45:00.000Z');
  const T = (n) => get('SELECT id FROM teams WHERE name = ?', n).id;
  const podiums = [['Paris SG', 'Marseille', 'Monaco'], ['Paris SG', 'Lille', 'Marseille'], ['Paris SG', 'Monaco', 'Lyon'], ['Marseille', 'Paris SG', 'Lens'], ['Paris SG', 'Lyon', 'Lille']];
  const rel = [['Le Mans', 'Troyes', 'Angers'], ['Le Havre', 'Le Mans', 'Lorient'], ['Troyes', 'Auxerre', 'Le Mans'], ['Angers', 'Le Havre', 'Troyes']];
  const scorers = ['Esteban Lepaul', 'Mason Greenwood', 'Ousmane Dembélé', 'Joaquín Panichelli'];
  const assists = ['Vitinha', 'Adrien Thomasson', 'Mason Greenwood'];
  users.filter((u) => !u.bot).forEach((u, i) => {
    const p = podiums[i % podiums.length];
    const data = { champion: T(p[0]), second: T(p[1]), third: T(p[2]), relegated: rel[i % rel.length].map(T), flop: T(['Nice', 'Lyon', 'Lille', 'Monaco'][i % 4]), surprise: T(['Lens', 'Strasbourg', 'Rennes', 'Toulouse'][i % 4]), scorer: scorers[i % scorers.length], assist: assists[i % assists.length] };
    run('INSERT INTO season_bets(user_id, data, updated_at) VALUES(?,?,?)', u.id, JSON.stringify(data), t0);
  });

  // Quelques notifications et la Gazette de la dernière journée pour Max
  const max = byName('Max').id;
  const note = (title, body, url) => run('INSERT INTO notifications(user_id, title, body, url, created_at) VALUES(?,?,?,?,?)', max, title, body, url, new Date().toISOString());
  note('🏆 Journée 14 terminée', 'Les Potes du Dimanche : ouvre le bilan pour voir qui a gagné la journée et où tu te situes au général.', '/#/bilan/14');
  note('🎉 Sofiane rejoint Les Potes du Dimanche', 'Un adversaire de plus dans la clique. Que le meilleur gagne !', `/#/clique/${L1}`);
  run('INSERT INTO gazettes(league_id, matchday, text, created_at) VALUES(?,?,?,?)', L1, 14,
    'INÈS MET TOUT LE MONDE D\'ACCORD\n\nÉdition de démonstration. Avec le coach IA activé, la Gazette raconte ici la vraie journée de ta clique : le héros, la dégringolade, le malus qui fait mal et le duel contre le Coach.\n\nRendez-vous à la prochaine journée.', t0);
  console.log(`Démo prête : ${users.length - 1} joueurs + Le Coach, 2 cliques, journées 1 à ${lastDay} pronostiquées. Connexion : Max / cliquebet`);
})().catch((e) => { console.error(e); process.exit(1); });
