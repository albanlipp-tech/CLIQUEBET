'use strict';
// Test de charge : simule une plateforme de N comptes (500 000 par défaut).
//   node scripts/loadtest.js seed   -> crée les comptes, ligues et pronos, puis mesure le calcul des points et les classements
//   node scripts/loadtest.js http   -> bombarde un serveur déjà lancé sur cette base (voir README)
// À lancer avec DATA_DIR pointant sur un dossier jetable. Ne jamais l'exécuter sur la base de production.
const path = require('path');
const crypto = require('crypto');
const cmd = process.argv[2];
const N = Number(process.env.LT_USERS) || 500000;
const SESSIONS = 3000;
process.env.SYNC = 'off'; process.env.PUSH = 'off'; process.env.DETAILS = 'off'; process.env.HIGHLIGHTS = 'off';
if (!process.env.DATA_DIR) { console.error('DATA_DIR requis (dossier jetable).'); process.exit(1); }
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const ms = (t) => `${(Number(process.hrtime.bigint() - t) / 1e6).toFixed(1)} ms`;
const tick = () => process.hrtime.bigint();

async function seed() {
  const { db, get, all, run } = require('../server/db');
  const sync = require('../server/sync');
  const scorer = require('../server/scorer');
  const board = require('../server/board');
  const game = require('../server/game');
  if (get('SELECT COUNT(*) AS c FROM users').c) { console.error('La base contient déjà des comptes : choisis un DATA_DIR vide.'); process.exit(1); }
  sync.upsertEvents(require('../test/fixtures/season-2026.json'));
  run('UPDATE matches SET scored_sig = NULL');
  const t0 = tick();
  const iso = '2026-08-01T10:00:00.000Z';
  const insU = db.prepare('INSERT INTO users(id, username, username_lc, pass_hash, is_admin, emoji, created_at) VALUES(?,?,?,?,?,?,?)');
  const insS = db.prepare('INSERT INTO user_scores(user_id) VALUES(?)');
  const insL = db.prepare('INSERT INTO leagues(id, name, code, owner_id, prize, created_at) VALUES(?,?,?,?,?,?)');
  const insM = db.prepare('INSERT INTO league_members(league_id, user_id, joined_at) VALUES(?,?,?)');
  const insP = db.prepare('INSERT INTO predictions(user_id, match_id, home, away, bonus, malus, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)');
  const B = 50000;
  for (let a = 1; a <= N; a += B) {
    db.exec('BEGIN');
    for (let i = a; i < a + B && i <= N; i++) {
      insU.run(i, `joueur${i}`, `joueur${i}`, 'scrypt$00$00', i === 1 ? 1 : 0, '⚽', iso);
      insS.run(i);
      const lg = Math.ceil(i / 10); // ligues de 10 joueurs
      if (i % 10 === 1) insL.run(lg, `Ligue ${lg}`, `L${lg.toString(36).toUpperCase().padStart(7, '0')}`, i, 'Un maillot', iso);
      insM.run(lg, i, iso);
    }
    db.exec('COMMIT');
  }
  console.log(`${N.toLocaleString('fr-FR')} comptes et ${Math.ceil(N / 10).toLocaleString('fr-FR')} ligues créés en ${ms(t0)}`);
  // Pronos : deux journées terminées (13 et 14) et la journée à venir (15, 70 % des joueurs)
  let seedv = 12345;
  const rnd = () => { seedv = (seedv * 1664525 + 1013904223) >>> 0; return seedv / 4294967296; };
  const pick = () => { const r = rnd(); return r < 0.3 ? 0 : r < 0.68 ? 1 : r < 0.9 ? 2 : 3; };
  const t1 = tick();
  let rows = 0;
  for (const md of [13, 14, 15]) {
    const mids = all('SELECT id FROM matches WHERE matchday = ? ORDER BY kickoff, id', md).map((m) => m.id);
    const counts = mids.map(() => new Map());
    for (let a = 1; a <= N; a += B) {
      db.exec('BEGIN');
      for (let i = a; i < a + B && i <= N; i++) {
        if (md === 15 && rnd() > 0.7) continue;
        for (let k = 0; k < mids.length; k++) {
          const h = pick(), w = pick();
          insP.run(i, mids[k], h, w, k < 2 ? 1 : 0, k === 2 ? 1 : 0, iso, iso);
          const key = h * 16 + w; counts[k].set(key, (counts[k].get(key) || 0) + 1);
          rows++;
        }
      }
      db.exec('COMMIT');
    }
    db.exec('BEGIN');
    mids.forEach((id, k) => counts[k].forEach((n, key) => run('INSERT INTO pred_counts(match_id, home, away, n) VALUES(?,?,?,?)', id, key >> 4, key & 15, n)));
    db.exec('COMMIT');
  }
  console.log(`${rows.toLocaleString('fr-FR')} pronos insérés en ${ms(t1)}`);
  db.exec('BEGIN');
  for (let k = 0; k < SESSIONS; k++) {
    const id = 1 + Math.floor((k * (N - 1)) / SESSIONS);
    run('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES(?,?,?,?)', sha(`lt-${id}`), id, iso, '2099-01-01T00:00:00.000Z');
  }
  db.exec('COMMIT');

  // 1. Calcul des points de deux journées complètes (18 matchs × N pronos)
  const t2 = tick();
  let longest = 0, lastT = Date.now();
  const probe = setInterval(() => { const d = Date.now() - lastT - 20; if (d > longest) longest = d; lastT = Date.now(); }, 20);
  await scorer.run();
  clearInterval(probe);
  const scored = get('SELECT COUNT(*) AS c FROM predictions WHERE pts IS NOT NULL').c;
  console.log(`Points calculés pour ${scored.toLocaleString('fr-FR')} pronos en ${ms(t2)} (plus long blocage du processus : ${longest} ms)`);
  const one = get(`SELECT * FROM matches WHERE matchday = 14 ORDER BY kickoff LIMIT 1`);
  run('UPDATE matches SET home_score = home_score + 1 WHERE id = ?', one.id);
  const t3 = tick();
  await scorer.run();
  console.log(`Correction d'un score (recalcul d'un match, ${N.toLocaleString('fr-FR')} pronos) : ${ms(t3)}`);

  // 2. Lectures
  const u = { id: Math.floor(N / 2) + 1, username: 'x' };
  const lg = Math.ceil(u.id / 10);
  const bench = (label, fn, n = 200) => {
    fn(); // premier appel : à froid
    const t = tick();
    for (let i = 0; i < n; i++) { board.flush(); fn(); }
    console.log(`${label} : ${(Number(process.hrtime.bigint() - t) / 1e6 / n).toFixed(2)} ms en moyenne (cache vidé à chaque appel)`);
  };
  bench('Classement global (top 50 + mon rang parmi tous)', () => board.globalBoard(u.id), 20);
  bench('Classement global d\'une journée', () => board.globalBoard(u.id, { matchday: 14 }), 20);
  bench('Classement d\'une ligue (10 joueurs, malus inclus)', () => board.leagueBoard(lg));
  bench('Journée vue depuis une ligue (9 matchs)', () => game.matchdayView(u, 15, lg));
  bench('Bilan de journée', () => board.recap(u, 14, lg));
  const mid = get('SELECT id FROM matches WHERE matchday = 15 ORDER BY kickoff DESC LIMIT 1').id;
  let k = 0;
  const t4 = tick();
  for (let i = 0; i < 5000; i++) game.savePrediction({ id: 1 + ((i * 97) % N) }, mid, { home: k++ % 4, away: 1 });
  console.log(`Enregistrement d'un prono : ${(Number(process.hrtime.bigint() - t4) / 1e6 / 5000).toFixed(3)} ms en moyenne (${Math.round(5000 / (Number(process.hrtime.bigint() - t4) / 1e9)).toLocaleString('fr-FR')} par seconde sur un seul processus)`);
  const size = require('fs').statSync(path.join(process.env.DATA_DIR, 'cliquebet.db')).size;
  console.log(`Taille de la base : ${(size / 1e9).toFixed(2)} Go`);
}

async function http() {
  const base = process.env.LT_URL || 'http://127.0.0.1:4900';
  const seconds = Number(process.env.LT_SECONDS) || 20, conc = Number(process.env.LT_CONCURRENCY) || 200;
  const users = Array.from({ length: SESSIONS }, (_, k) => 1 + Math.floor((k * (N - 1)) / SESSIONS));
  const first = await (await fetch(`${base}/api/matchday/15`, { headers: { cookie: `cb_session=lt-${users[0]}` } })).json();
  const open = first.matches.filter((m) => !m.started).map((m) => m.id);
  if (!open.length) throw new Error('Aucun match ouvert sur la journée 15 (vérifie la date simulée).');
  const lat = {}; let errors = 0, total = 0;
  const end = Date.now() + seconds * 1000;
  const one = async () => {
    while (Date.now() < end) {
      const id = users[Math.floor(Math.random() * users.length)], lg = Math.ceil(id / 10), r = Math.random();
      const h = { cookie: `cb_session=lt-${id}`, 'x-requested-with': 'cliquebet', 'content-type': 'application/json' };
      let name, url, opt = { headers: h };
      if (r < 0.45) { name = 'journée (ligue)'; url = `/api/matchday/15?league=${lg}`; }
      else if (r < 0.65) { name = 'enregistrer un prono'; url = `/api/predictions/${open[Math.floor(Math.random() * open.length)]}`; opt = { method: 'PUT', headers: h, body: JSON.stringify({ home: Math.floor(Math.random() * 4), away: Math.floor(Math.random() * 4) }) }; }
      else if (r < 0.80) { name = 'classement de ligue'; url = `/api/leaderboard?league=${lg}`; }
      else if (r < 0.88) { name = 'classement global'; url = '/api/leaderboard'; }
      else if (r < 0.95) { name = 'ouverture de l\'app'; url = '/api/state'; }
      else { name = 'analyse d\'un match'; url = `/api/stats/match/${open[0]}`; }
      const t = process.hrtime.bigint();
      try { const res = await fetch(base + url, opt); await res.arrayBuffer(); if (!res.ok) errors++; } catch { errors++; }
      (lat[name] = lat[name] || []).push(Number(process.hrtime.bigint() - t) / 1e6);
      total++;
    }
  };
  await Promise.all(Array.from({ length: conc }, one));
  const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(0);
  console.log(`${total.toLocaleString('fr-FR')} requêtes en ${seconds} s avec ${conc} connexions simultanées → ${Math.round(total / seconds).toLocaleString('fr-FR')} requêtes/s, ${errors} erreur(s)`);
  for (const [name, a] of Object.entries(lat)) { a.sort((x, y) => x - y); console.log(`  ${name.padEnd(24)} médiane ${q(a, 0.5)} ms · p95 ${q(a, 0.95)} ms · p99 ${q(a, 0.99)} ms (${a.length})`); }
}

(cmd === 'seed' ? seed() : cmd === 'http' ? http() : Promise.reject(new Error('Usage : node scripts/loadtest.js seed|http'))).catch((e) => { console.error(e); process.exit(1); });
