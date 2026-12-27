'use strict';
// Probabilité de chaque score. Trois sources croisées :
//   1. les cotes 1/N/2 des bookmakers, quand elles sont publiées (ce qui est joué ailleurs) ;
//   2. le modèle de l'app (forces d'attaque et de défense sur la saison) ;
//   3. les vrais scores des matchs comparables de Ligue 1 depuis 1993 (server/l1-history.bin, voir scripts/build-score-history.js).
const fs = require('fs'), path = require('path');
const N = 8; // scores de 0 à 7 buts par équipe
const HIST = (() => { try { return fs.readFileSync(path.join(__dirname, 'l1-history.bin')); } catch { return Buffer.alloc(0); } })();
const TOTAL = HIST.length >> 2;
const LOG = Float64Array.from({ length: 256 }, (_, i) => Math.log(Math.max(1, i) / 60));
const BW = 0.3, W_HIST = 0.3, W_MARKET = 0.65; // BW et W_HIST choisis sur les saisons 1993-2017, vérifiés sur 2017-2026

const outcome = (mx) => { const p = [0, 0, 0]; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) p[i > j ? 0 : i === j ? 1 : 2] += mx[i][j]; return p; };

// Les buts attendus que racontent des cotes 1/N/2 : ceux dont le modèle redonne les mêmes probabilités
function fromMarket(k, scoreMatrix) {
  const err = (h, a) => { const p = outcome(scoreMatrix(h, a)); return (p[0] - k.home) ** 2 + (p[1] - k.draw) ** 2 + (p[2] - k.away) ** 2; };
  let h = 1.4, a = 1.1, best = err(h, a);
  for (let step = 0.4; step > 0.004; step /= 2) for (let moved = true; moved;) {
    moved = false;
    for (const [dh, da] of [[step, 0], [-step, 0], [0, step], [0, -step], [step, step], [-step, -step], [step, -step], [-step, step]]) {
      const x = Math.min(4.2, Math.max(0.15, h + dh)), y = Math.min(4.2, Math.max(0.15, a + da)), e = err(x, y);
      if (e < best - 1e-12) { h = x; a = y; best = e; moved = true; }
    }
  }
  return [h, a];
}

// Les matchs comparables : même niveau de buts attendus des deux côtés. Pondérés selon leur ressemblance.
function similar(lh, la) {
  const w = Array.from({ length: N }, () => new Float64Array(N)), n = Array.from({ length: N }, () => new Uint16Array(N));
  const x = Math.log(lh), y = Math.log(la);
  let sw = 0, count = 0;
  for (let i = 0; i < HIST.length; i += 4) {
    const d = (LOG[HIST[i]] - x) ** 2 + (LOG[HIST[i + 1]] - y) ** 2;
    if (d > 0.81) continue;
    const k = Math.exp(-d / (2 * BW * BW)), a = Math.min(N - 1, HIST[i + 2]), b = Math.min(N - 1, HIST[i + 3]);
    w[a][b] += k; sw += k;
    if (d < 0.0625) { n[a][b]++; count++; }
  }
  return { w, sw, n, count };
}

const cache = new Map();
/** lh, la : buts attendus du modèle ; market : probabilités 1/N/2 tirées des cotes, ou null. */
function scores(lh, la, market, scoreMatrix) {
  const key = [lh.toFixed(3), la.toFixed(3), market ? `${market.home}/${market.draw}/${market.away}` : '-'].join('|');
  const hit = cache.get(key); if (hit) return hit;
  let h = lh, a = la;
  if (market) { const [mh, ma] = fromMarket(market, scoreMatrix); h = mh ** W_MARKET * lh ** (1 - W_MARKET); a = ma ** W_MARKET * la ** (1 - W_MARKET); }
  const mx = scoreMatrix(h, a), s = similar(h, a), wh = s.count >= 80 ? W_HIST : 0;
  const p = mx.map((row, i) => row.map((v, j) => (1 - wh) * v + (wh ? (wh * s.w[i][j]) / s.sw : 0)));
  const out = { p, seen: s.n.map((r) => [...r]), similar: s.count, total: TOTAL, market: !!market };
  if (cache.size > 400) cache.clear();
  cache.set(key, out);
  return out;
}
module.exports = { scores, fromMarket, TOTAL };
