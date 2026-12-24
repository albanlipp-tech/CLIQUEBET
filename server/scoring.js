'use strict';
// Règles de points — fonctions pures, testées dans test/scoring.test.js

const outcome = (h, a) => (h > a ? 'home' : h < a ? 'away' : 'draw');

/**
 * Points de base d'un prono.
 *  5 = score exact "contre la cote" (cote du résultat réel >= seuil)
 *  3 = score exact
 *  2 = bon résultat + bon écart de buts
 *  1 = bon résultat (1/N/2)
 *  0 = raté
 */
function basePoints(ph, pa, sh, sa, odds, upsetOdds) {
  if (ph === sh && pa === sa) {
    const o = odds ? odds[outcome(sh, sa)] : null;
    if (o && upsetOdds && o >= upsetOdds) return { pts: 5, kind: 'upset' };
    return { pts: 3, kind: 'exact' };
  }
  if (outcome(ph, pa) === outcome(sh, sa)) {
    if (ph - pa === sh - sa) return { pts: 2, kind: 'diff' };
    return { pts: 1, kind: 'result' };
  }
  return { pts: 0, kind: 'miss' };
}

/**
 * Points d'un prono avec ses jokers.
 * - bonus : double les points si le score est exact
 * - malus : si le score est exact, les autres joueurs perdent `malusPenalty` points
 * - ht : prono changé à la mi-temps (coaching), le score exact vaut 3 points au plus, jamais 5
 * - fan : match du club de cœur du joueur, un score exact rapporte `fanBonus` points de plus
 * Les paris osés sont récompensés (jamais sur un prono changé à la mi-temps, jamais doublés par le bonus ×2) :
 * - prime d'audace : bon résultat annoncé à une cote d'au moins `daringOdds` : +1 ; d'au moins `daringOdds2` : +2.
 *   Le score exact « contre la cote » (5 points) contient déjà la première prime : il ne gagne que +1, à partir de `daringOdds2`.
 * - score fou : score exact d'un match à `wildGoals` buts ou plus : +1
 */
function predictionPoints(pred, match, cfg) {
  if (match.home_score == null || match.away_score == null) return null;
  const odds = { home: match.odds_home, draw: match.odds_draw, away: match.odds_away };
  // Un prono changé à la mi-temps ne peut pas valoir « contre la cote » : la surprise n'en est plus une quand on a vu 45 minutes
  const b = basePoints(pred.home, pred.away, match.home_score, match.away_score, odds, pred.ht ? null : cfg.upsetOdds);
  const exact = b.kind === 'exact' || b.kind === 'upset';
  const doubled = !!pred.bonus && exact;
  let daring = 0, wild = false;
  if (!pred.ht && b.kind !== 'miss') {
    const o = odds[outcome(match.home_score, match.away_score)];
    const level = o && cfg.daringOdds2 && o >= cfg.daringOdds2 ? 2 : o && cfg.daringOdds && o >= cfg.daringOdds ? 1 : 0;
    daring = b.kind === 'upset' ? Math.max(0, level - 1) : level;
    wild = exact && !!cfg.wildGoals && match.home_score + match.away_score >= cfg.wildGoals;
  }
  return {
    base: b.pts,
    kind: b.kind,
    pts: (doubled ? b.pts * 2 : b.pts) + (pred.fan && exact ? cfg.fanBonus || 0 : 0) + daring + (wild ? 1 : 0),
    daring,
    wild,
    doubled,
    fan: !!pred.fan && exact && !!cfg.fanBonus,
    malusHit: !!pred.malus && exact,
  };
}

const normName = (s) => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Points des paris de saison d'un joueur.
 * results = { standings:[teamId du 1er au dernier], scorers:[noms], assists:[noms] }
 */
function seasonPoints(bets, results, sp) {
  const detail = {};
  let total = 0;
  if (!bets || !results || !Array.isArray(results.standings) || !results.standings.length) return { total, detail };
  const rank = new Map(results.standings.map((id, i) => [Number(id), i + 1]));
  const n = results.standings.length;
  const add = (k, pts) => { detail[k] = pts; total += pts; };

  [['champion', 1], ['second', 2], ['third', 3]].forEach(([k, pos]) => {
    if (bets[k] == null) return;
    const r = rank.get(Number(bets[k]));
    if (r === pos) add(k, sp[k]);
    else if (r && r <= 3) add(k, sp.podium_misplaced);
    else add(k, 0);
  });
  (bets.relegated || []).forEach((id, i) => {
    if (id == null) return;
    const r = rank.get(Number(id));
    add('relegated' + i, r && r > n - 3 ? sp.relegated : 0);
  });
  if (bets.flop != null) { const r = rank.get(Number(bets.flop)); add('flop', r && r > 5 ? sp.flop : 0); }
  if (bets.surprise != null) { const r = rank.get(Number(bets.surprise)); add('surprise', r && r <= 5 ? sp.surprise : 0); }
  if (bets.scorer) add('scorer', (results.scorers || []).map(normName).includes(normName(bets.scorer)) ? sp.scorer : 0);
  if (bets.assist) add('assist', (results.assists || []).map(normName).includes(normName(bets.assist)) ? sp.assist : 0);
  return { total, detail };
}

module.exports = { outcome, basePoints, predictionPoints, seasonPoints, normName };
