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
