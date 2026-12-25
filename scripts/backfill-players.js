'use strict';
// Rattrapage des joueurs de Ligue 1 : effectifs des clubs puis une ligne par joueur pour chaque match terminé.
//
//   node --disable-warning=ExperimentalWarning scripts/backfill-players.js [options]
//     --rosters            (re)charge l'effectif des clubs avant les matchs
//     --limit N            nombre de matchs à traiter (défaut : tous ceux en retard)
//     --delay MS           pause entre deux requêtes (défaut 300 ms, soit environ 3 requêtes par seconde)
//     --cache DOSSIER      garde les réponses brutes du fournisseur dans ce dossier et les relit au lieu de retélécharger
//     --photos             cherche les photos des joueurs qui n'en ont pas (Wikimedia Commons, puis le flux)
//     --values DOSSIER     importe des pages « effectif » et « absences » déjà enregistrées (squad-<club>.html, abs-<club>.html)
//
// Travaille sur la base désignée par DATA_DIR ou DB_FILE, comme le serveur. Sans risque à relancer : tout est mis à jour en place.
process.env.SYNC = process.env.SYNC || 'off';
process.env.PUSH = 'off';
const fs = require('fs');
const path = require('path');
const provider = require('../server/provider-espn');
const players = require('../server/players');
const P = require('../server/players-parse');
const tm = require('../server/provider-transfermarkt');

const arg = (name, def = null) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? def : process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true; };
const delay = Number(arg('delay', 300));
const cacheDir = arg('cache');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function viaCache(name, fetcher) {
  if (!cacheDir || cacheDir === true) { const r = await fetcher(); await sleep(delay); return r; }
  fs.mkdirSync(cacheDir, { recursive: true });
  const f = path.join(cacheDir, name);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const r = await fetcher();
  fs.writeFileSync(f, JSON.stringify(r));
  await sleep(delay);
  return r;
}

(async () => {
  const teams = players.activeTeams();
  if (arg('rosters') || !players.overview().players) {
    let n = 0;
    for (const t of teams) {
      try {
        const r = players.applyRoster(t.id, P.rosterPlayers(await viaCache(`roster-${t.ext_id}.json`, () => provider.fetchRoster(t.ext_id))));
        n += r.n || 0;
        console.log(`effectif ${t.name} : ${r.skipped ? 'ignoré (liste incomplète)' : `${r.n} joueurs (${r.added} nouveaux, ${r.moved} arrivés, ${r.gone} partis)`}`);
      } catch (e) { console.warn(`effectif ${t.name} : ${e.message}`); }
    }
    console.log(`→ ${n} joueurs dans ${teams.length} effectifs`);
  }
  const limit = Number(arg('limit', 0)) || 1000;
  const r = await players.backfill({ limit, delayMs: 0, fetchSummary: (ext) => viaCache(`summary-${ext}.json`, () => provider.fetchSummary(ext)), log: (s) => console.log(s) });
  console.log(`→ ${r.matches} matchs, ${r.lines} lignes joueur, ${r.errors} erreurs, ${r.left} matchs encore en retard`);

  const dir = arg('values');
  if (dir && dir !== true) {
    let valued = 0, matched = 0, abs = 0, risks = 0; const missing = [];
    for (const t of teams) {
      const c = tm.CLUBS[t.ext_id];
      const read = (kind) => { const f = path.join(dir, `${kind}-${t.ext_id}.html`); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; };
      const sq = read('squad'), ab = read('abs');
      if (sq && c && tm.isClubPage(sq, c.expect)) {
        const v = players.applyValues(t.id, tm.parseSquad(sq));
        valued += v.valued; matched += v.matched; missing.push(...v.unmatched.map((n) => `${n} (${t.name})`));
        console.log(`valeurs ${t.name} : ${v.read} lus, ${v.matched} rapprochés, ${v.valued} valeurs, non rapprochés : ${v.unmatched.join(', ') || 'aucun'}`);
      } else console.log(`valeurs ${t.name} : page absente ou refusée`);
      if (ab && c && tm.isClubPage(ab, c.expect)) {
        const a = players.applyAbsences(t.id, tm.parseAbsences(ab));
        abs += a.absences; risks += a.risks;
        console.log(`absences ${t.name} : ${a.absences} indisponibles, ${a.risks} sous la menace${a.unmatched.length ? `, non rapprochés : ${a.unmatched.join(', ')}` : ''}`);
      } else console.log(`absences ${t.name} : page absente ou refusée`);
    }
    console.log(`→ ${matched} joueurs rapprochés, ${valued} valeurs, ${missing.length} non rapprochés ; ${abs} indisponibles, ${risks} sous la menace`);
  }
  if (arg('photos')) {
    const r = await require('../server/player-photos').refreshAll({ log: (s) => console.log('photos ·', s) });
    console.log(`→ ${r.found} photos trouvées pour ${r.checked} joueurs cherchés dans ${r.clubs} clubs, ${r.errors} erreurs`);
  }
  console.log(JSON.stringify(players.overview()));
})().catch((e) => { console.error(e); process.exit(1); });
