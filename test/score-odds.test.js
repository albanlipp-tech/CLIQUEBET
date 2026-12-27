'use strict';
// Probabilité de chaque score : cohérence des trois sources (cotes, modèle, matchs comparables).
process.env.DB_FILE = process.env.DB_FILE || ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scores, fromMarket, TOTAL } = require('../server/score-odds');
const { scoreMatrix, marketProbs } = require('../server/stats');
const sum = (m) => m.flat().reduce((a, b) => a + b, 0);
const side = (p) => { const r = [0, 0, 0]; p.forEach((row, i) => row.forEach((v, j) => { r[i > j ? 0 : i === j ? 1 : 2] += v; })); return r; };

test('probabilités de score : elles font 100 % et viennent bien de l\'historique', () => {
  assert.ok(TOTAL > 10000);
  const r = scores(1.6, 1.1, null, scoreMatrix);
  assert.ok(Math.abs(sum(r.p) - 1) < 0.001);
  assert.ok(r.similar > 500 && sum(r.seen) === r.similar);
  assert.equal(r.market, false);
  assert.ok(r.p[1][0] > r.p[5][4]);
});
test('probabilités de score : les cotes déplacent le pronostic vers le favori', () => {
  const k = marketProbs({ home: 1.35, draw: 5, away: 9 }), sans = side(scores(1.3, 1.3, null, scoreMatrix).p), avec = side(scores(1.3, 1.3, k, scoreMatrix).p);
  assert.ok(avec[0] > sans[0] + 0.1);
  const [h, a] = fromMarket(k, scoreMatrix);
  assert.ok(Math.abs(side(scoreMatrix(h, a))[0] - k.home) < 0.03);
});
