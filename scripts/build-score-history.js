'use strict';
// Construit server/l1-history.bin : chaque match de Ligue 1 depuis 1993, avec les buts attendus AVANT le match et le score final.
//   git clone --depth 1 https://github.com/datasets/football-datasets
//   node scripts/build-score-history.js football-datasets/datasets/ligue-1
// Données : football-datasets (licence PDDL, domaine public), d'après football-data.co.uk.
// 4 octets par match : buts attendus à domicile x 60, à l'extérieur x 60, buts à domicile, buts à l'extérieur.
const fs = require('fs'), path = require('path');
const dir = process.argv[2];
if (!dir) { console.error('Dossier des fichiers season-XXYY.csv requis.'); process.exit(1); }
const year = (f) => { const y = Number(f.slice(7, 9)); return y > 50 ? 1900 + y : 2000 + y; };
const files = fs.readdirSync(dir).filter((f) => /^season-\d{4}\.csv$/.test(f)).sort((a, b) => year(a) - year(b));
const K = 6; // inertie : une équipe commence chaque saison au niveau moyen
const clamp = (x) => Math.min(3.8, Math.max(0.25, x));
let muH = 1.45, muA = 1.02;
const out = [];
for (const f of files) {
  const [head, ...rows] = fs.readFileSync(path.join(dir, f), 'utf8').trim().split(/\r?\n/).map((l) => l.split(','));
  const at = (k) => head.indexOf(k), [d, h, a, hg, ag] = ['Date', 'HomeTeam', 'AwayTeam', 'FTHG', 'FTAG'].map(at);
  const T = new Map(), of = (n) => { if (!T.has(n)) T.set(n, { gf: 0, ga: 0, xf: 0, xa: 0, n: 0 }); return T.get(n); };
  for (const r of rows.filter((x) => x[hg] !== '' && x[ag] !== '' && x[hg] != null).sort((x, y) => (x[d] < y[d] ? -1 : x[d] > y[d] ? 1 : 0))) {
    const H = of(r[h]), A = of(r[a]), gh = Number(r[hg]), ga = Number(r[ag]);
    if (!Number.isFinite(gh) || !Number.isFinite(ga)) continue;
    const atk = (t) => (t.gf + K) / (t.xf + K), def = (t) => (t.ga + K) / (t.xa + K);
    // Uniquement avec les matchs déjà joués : jamais d'information venue du futur
    if (H.n >= 5 && A.n >= 5) out.push(Math.round(clamp(muH * atk(H) * def(A)) * 60), Math.round(clamp(muA * atk(A) * def(H)) * 60), gh, ga);
    H.gf += gh; H.xf += muH; H.ga += ga; H.xa += muA; A.gf += ga; A.xf += muA; A.ga += gh; A.xa += muH; H.n++; A.n++;
    muH += 0.004 * (gh - muH); muA += 0.004 * (ga - muA);
  }
}
fs.writeFileSync(path.join(__dirname, '..', 'server', 'l1-history.bin'), Buffer.from(out));
console.log(`${files.length} saisons, ${out.length / 4} matchs`);
