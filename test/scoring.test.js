'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { basePoints, predictionPoints, seasonPoints } = require('../server/scoring');

const odds = { home: 1.5, draw: 4.2, away: 6.5 };
const cfg = { upsetOdds: 4 };

test('barème : 0 / 1 / 2 / 3 / 5', () => {
  assert.equal(basePoints(0, 1, 2, 0, odds, 4).pts, 0, 'mauvais résultat');
  assert.equal(basePoints(1, 0, 3, 1, odds, 4).pts, 1, 'bon vainqueur seulement');
  assert.equal(basePoints(2, 1, 1, 0, odds, 4).pts, 2, 'bon vainqueur + bon écart');
  assert.equal(basePoints(2, 0, 2, 0, odds, 4).pts, 3, 'score exact, favori');
  assert.equal(basePoints(0, 1, 0, 1, odds, 4).pts, 5, 'score exact contre la cote');
  assert.equal(basePoints(1, 1, 1, 1, odds, 4).pts, 5, 'nul exact avec une cote du nul ≥ seuil');
});

test('un nul non exact vaut 2 points (bon résultat et bon écart)', () => {
  assert.deepEqual(basePoints(0, 0, 2, 2, odds, 4), { pts: 2, kind: 'diff' });
});

test('sans cotes, un score exact vaut 3 points', () => {
  assert.equal(basePoints(0, 3, 0, 3, null, 4).pts, 3);
});

test('bonus : double uniquement si le score est exact', () => {
  const m = { home_score: 2, away_score: 1, odds_home: 1.5, odds_draw: 4.2, odds_away: 6.5 };
  assert.equal(predictionPoints({ home: 2, away: 1, bonus: 1 }, m, cfg).pts, 6);
  assert.equal(predictionPoints({ home: 1, away: 0, bonus: 1 }, m, cfg).pts, 2);
  const upset = { ...m, home_score: 0, away_score: 2 };
  assert.equal(predictionPoints({ home: 0, away: 2, bonus: 1 }, upset, cfg).pts, 10, '5 pts doublés');
});

test('malus : déclenché uniquement sur score exact', () => {
  const m = { home_score: 1, away_score: 1, odds_home: 2, odds_draw: 3.2, odds_away: 3.5 };
  assert.equal(predictionPoints({ home: 1, away: 1, malus: 1 }, m, cfg).malusHit, true);
  assert.equal(predictionPoints({ home: 0, away: 0, malus: 1 }, m, cfg).malusHit, false);
  assert.equal(predictionPoints({ home: 1, away: 1, malus: 0 }, m, cfg).malusHit, false);
});

test('pas de score, pas de points', () => {
  assert.equal(predictionPoints({ home: 1, away: 1 }, { home_score: null, away_score: null }, cfg), null);
});

test('paris de saison', () => {
  const sp = { champion: 10, second: 6, third: 4, podium_misplaced: 2, relegated: 4, scorer: 8, assist: 8, flop: 6, surprise: 6 };
  const standings = Array.from({ length: 18 }, (_, i) => i + 1); // l'équipe n°k finit k-ième
  const results = { standings, scorers: ['Esteban Lepaul'], assists: ['Florian Thauvin', 'Ousmane Dembélé'] };
  const r = seasonPoints({
    champion: 1, second: 3, third: 9, relegated: [18, 16, 10], flop: 7, surprise: 4, scorer: 'esteban  LEPAUL', assist: 'ousmane dembele',
  }, results, sp);
  assert.equal(r.detail.champion, 10);
  assert.equal(r.detail.second, 2, 'sur le podium mais pas à la bonne place');
  assert.equal(r.detail.third, 0);
  assert.equal(r.detail.relegated0 + r.detail.relegated1 + r.detail.relegated2, 8);
  assert.equal(r.detail.flop, 6, 'habitué du top 5 qui finit 7e');
  assert.equal(r.detail.surprise, 6, 'outsider qui finit 4e');
  assert.equal(r.detail.scorer, 8, 'nom comparé sans accents ni casse');
  assert.equal(r.detail.assist, 8, 'co-meilleur passeur accepté');
  assert.equal(r.total, 48);
});

test('paris osés : prime d\'audace selon la cote, score fou, jamais sur un prono changé à la mi-temps', () => {
  const c = { upsetOdds: 4, daringOdds: 3.5, daringOdds2: 6, wildGoals: 5, fanBonus: 2 };
  const m = (hs, as, oh, od, oa) => ({ home_score: hs, away_score: as, odds_home: oh, odds_draw: od, odds_away: oa });
  // Victoire à l'extérieur cotée 3,80 : bon résultat 1 + 1, bon écart 2 + 1, score exact 3 + 1 (sous le seuil « contre la cote »)
  assert.deepEqual([predictionPoints({ home: 0, away: 3 }, m(0, 1, 1.9, 3.4, 3.8), c).pts, predictionPoints({ home: 1, away: 2 }, m(0, 1, 1.9, 3.4, 3.8), c).pts, predictionPoints({ home: 0, away: 1 }, m(0, 1, 1.9, 3.4, 3.8), c).pts], [2, 3, 4]);
  // Cote de 7 : +2 sur le bon résultat ; le score exact contre la cote passe de 5 à 6
  const big = m(1, 2, 1.3, 5, 7);
  assert.equal(predictionPoints({ home: 0, away: 1 }, big, c).pts, 4, 'bon écart 2 + 2');
  assert.deepEqual([predictionPoints({ home: 1, away: 2 }, big, c).pts, predictionPoints({ home: 1, away: 2 }, big, c).kind, predictionPoints({ home: 1, away: 2 }, big, c).daring], [6, 'upset', 1]);
  assert.equal(predictionPoints({ home: 1, away: 2, bonus: 1 }, big, c).pts, 11, 'le bonus ×2 double les 5 points, pas la prime');
  // Favori : aucune prime ; raté : rien
  assert.equal(predictionPoints({ home: 2, away: 0 }, m(1, 0, 1.3, 5, 7), c).pts, 1);
  assert.equal(predictionPoints({ home: 0, away: 1 }, m(1, 0, 1.3, 5, 7), c).pts, 0);
  // Score fou : 3-2 trouvé = 3 + 1 ; un 3-2 annoncé 4-3 (bon écart) n'y a pas droit
  assert.deepEqual([predictionPoints({ home: 3, away: 2 }, m(3, 2, 2, 3.3, 3.4), c).pts, predictionPoints({ home: 3, away: 2 }, m(3, 2, 2, 3.3, 3.4), c).wild], [4, true]);
  assert.equal(predictionPoints({ home: 4, away: 3 }, m(3, 2, 2, 3.3, 3.4), c).pts, 2);
  // Prono changé à la mi-temps : ni audace, ni score fou, ni « contre la cote »
  assert.equal(predictionPoints({ home: 1, away: 2, ht: 1 }, big, c).pts, 3);
  assert.equal(predictionPoints({ home: 3, away: 2, ht: 1 }, m(3, 2, 2, 3.3, 3.4), c).pts, 3);
  // Réglages à 0 : le barème d'origine
  assert.equal(predictionPoints({ home: 0, away: 1 }, big, { upsetOdds: 4, daringOdds: 0, daringOdds2: 0, wildGoals: 0 }).pts, 2);
});

test('météo : lecture des deux services de prévision, alerte quand les conditions pèsent', () => {
  process.env.DB_FILE = process.env.DB_FILE || ':memory:';
  const w = require('../server/weather');
  const met = w.parseMetNo(require('./fixtures/metno-sample.json'), Date.parse('2026-12-24T18:00:00Z'));
  assert.deepEqual([met.temp, met.sky, met.rain, met.source], [11.7, 'partly', 0, 'MET Norway']);
  assert.equal(met.wind, 38.9, '10,8 m/s convertis en km/h');
  assert.equal(w.parseMetNo(require('./fixtures/metno-sample.json'), Date.parse('2027-03-01T18:00:00Z')), null, 'hors de portée des prévisions : rien, plutôt qu\'une valeur fausse');
  const om = w.parseOpenMeteo({ hourly: { time: ['2027-01-02T15:00', '2027-01-02T16:00'], temperature_2m: [5, 4.2], apparent_temperature: [2, 1], precipitation_probability: [10, 80], precipitation: [0, 3.1], weather_code: [3, 63], wind_speed_10m: [12, 45], wind_gusts_10m: [20, 70] } }, Date.parse('2027-01-02T16:00:00Z'));
  assert.deepEqual([om.temp, om.sky, om.rainProb, om.wind], [4.2, 'rain', 80, 45]);
  assert.deepEqual([w.view(om).icon, w.view(om).alert], ['🌧️', 'vent fort, forte pluie']);
  assert.equal(w.view(met).alert, null);
  assert.equal(Object.keys(w.STADIUMS).length, 18);
});

test('synchro télé : le match tel que la télé du joueur le montre', () => {
  const tv = require('../server/tvsync');
  const MINUTE = 60e3, k1 = Date.parse('2026-12-13T19:45:55Z');
  const d = {
    periods: { k1, ht: k1 + 47 * MINUTE, k2: k1 + 64 * MINUTE, ft: k1 + 113 * MINUTE },
    events: [{ kind: 'goal', side: 'a', min: '18\'', ts: k1 + 18 * MINUTE, score: [0, 1] }, { kind: 'goal', side: 'h', min: '27\'', ts: k1 + 27 * MINUTE, score: [1, 1] }, { kind: 'yellow', side: 'h', min: '70\'', ts: k1 + 89 * MINUTE }],
    feed: [{ min: '18\'', kind: 'goal', text: 'But', ts: k1 + 18 * MINUTE }, { min: '27\'', kind: 'goal', text: 'But', ts: k1 + 27 * MINUTE }],
    momentum: { step: 3, values: Array(30).fill(10) }, ht: { h: 1, a: 1 }, added: { first: 2, second: 4 },
  };
  const live = { id: 1, status: 'live', kickoff: '2026-12-13T19:45:00Z', home_score: 1, away_score: 1, clock: '27\'' };
  // 20 secondes après l'égalisation
  const t = k1 + 27 * MINUTE + 20e3;
  assert.equal(tv.viewAt(live, d, 0, t), null, 'sans retard réglé : rien à retenir');
  const v = tv.viewAt(live, d, 30, t);
  assert.deepEqual([v.homeScore, v.awayScore, v.clock, v.events.length, v.feed.length], [0, 1, '27\'', 1, 1], 'avec 30 s de retard : le second but n\'est pas encore arrivé');
  assert.equal(v.momentum.values.length, 9);
  assert.equal(v.ht, null);
  assert.deepEqual([tv.viewAt(live, d, 10, t).homeScore, tv.viewAt(live, d, 10, t).awayScore], [1, 1], 'avec 10 s : le but est passé à la télé aussi');
  // La pause : la télé joue encore le temps additionnel
  const p = tv.viewAt({ ...live, clock: 'MT' }, d, 30, k1 + 47 * MINUTE + 10e3);
  assert.deepEqual([p.clock, p.phase, p.ht], ['45\'+2\'', 'h1', null]);
  assert.equal(tv.viewAt({ ...live, clock: 'MT' }, d, 30, k1 + 47 * MINUTE + 40e3).clock, 'MT');
  assert.equal(tv.viewAt({ ...live, clock: '50\'' }, d, 30, k1 + 68 * MINUTE + 40e3).clock, '50\'');
  // Coup de sifflet final : le résultat reste masqué le temps du retard, pas plus
  const fin = { ...live, status: 'finished', clock: '' };
  assert.equal(tv.viewAt(fin, d, 30, k1 + 113 * MINUTE + 20e3).status, 'live');
  assert.equal(tv.viewAt(fin, d, 30, k1 + 113 * MINUTE + 40e3), null);
  // Ligne de match retardée pour les vues de journée
  assert.deepEqual(tv.clockAt(tv.periodsOf(live, d), k1 - 5e3).phase, 'pre');
});
