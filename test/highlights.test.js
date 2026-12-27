'use strict';
process.env.DB_FILE = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isHighlightOf, parseFeed } = require('../server/details');

const T = (name, abbr) => ({ name, abbr });
const PSG = T('Paris SG', 'PSG'), PFC = T('Paris FC', 'PFC'), OM = T('Marseille', 'OM'), OL = T('Lyon', 'OL'), LENS = T('Lens', 'RCL'), ASSE = T('Saint-Étienne', 'ASSE');

test('reconnaît le résumé du bon match', () => {
  assert.equal(isHighlightOf('Résumé OL - OM (1-2) | J14 | Ligue 1 McDonald\'s 26/27', OL, OM), true);
  assert.equal(isHighlightOf('Le résumé de Lyon / Marseille', OL, OM), true);
  assert.equal(isHighlightOf('Highlights : RC Lens 2-0 AS Saint-Étienne', LENS, ASSE), true);
});

test('ignore les autres vidéos', () => {
  assert.equal(isHighlightOf('Le but incroyable de Gouiri contre Lyon', OL, OM), false, 'pas un résumé');
  assert.equal(isHighlightOf('Résumé OL - Lens (2-2)', OL, OM), false, 'autre affiche');
  assert.equal(isHighlightOf('Résumé Paris FC - OM', PSG, OM), false, 'Paris FC n\'est pas le PSG');
  assert.equal(isHighlightOf('Résumé Paris FC - OM', PFC, OM), true);
  assert.equal(isHighlightOf('Top 5 des buts de Lyon', OL, OM), false);
});

test('lecture du flux vidéo', () => {
  const xml = `<feed><entry><yt:videoId>abc123</yt:videoId><title>Résumé OL - OM &amp; réactions</title><published>2026-12-13T23:00:00+00:00</published></entry><entry><title>sans id</title></entry></feed>`;
  assert.deepEqual(parseFeed(xml), [{ id: 'abc123', title: 'Résumé OL - OM & réactions', published: '2026-12-13T23:00:00+00:00' }]);
});

test('titres de la Ligue 1 : les deux équipes et le score, sans le mot « résumé »', () => {
  const m = { matchday: 14, home_score: 1, away_score: 2 }, t = 'OLYMPIQUE LYONNAIS - OLYMPIQUE DE MARSEILLE (1-2) | Week 14 - Ligue 1 McDonald\'s 26/27';
  assert.equal(isHighlightOf(t, OL, OM, m), true);
  assert.equal(isHighlightOf(t, OL, OM, { ...m, away_score: 3 }), false, 'autre score');
  assert.equal(isHighlightOf(t, OL, OM, { ...m, matchday: 27 }), false, 'autre journée');
  assert.equal(isHighlightOf('Debrief Lyon - Marseille (1-2)', OL, OM, m), false);
  assert.equal(isHighlightOf('All goals Week 14 | Ligue 1 McDonald\'s 26/27', OL, OM, m), false);
  assert.equal(isHighlightOf('PARIS SAINT-GERMAIN - PARIS FOOTBALL CLUB (2-0) | Week 14', PSG, PFC, { matchday: 14, home_score: 2, away_score: 0 }), true);
});

test('résumés déjà connus : identifiants valides, sans doublon', () => {
  const { KNOWN } = require('../server/details');
  assert.equal(KNOWN.length, 41);
  assert.equal(new Set(KNOWN.map((v) => v.id)).size, 41);
  for (const v of KNOWN) assert.match(v.id, /^[\w-]{11}$/);
});
