'use strict';
// Centre de données : classement, forme, domicile/extérieur, bilans contre le haut/bas de tableau,
// xG estimé, modèle de probabilités (Poisson) et espérance de points pour chaque score possible.
const { get, all } = require('./db');
const { basePoints } = require('./scoring');
const scoreOdds = require('./score-odds');

let cache = { key: null, model: null };

const newRec = () => ({ p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 });
function addRec(r, gf, ga) {
  r.p++; r.gf += gf; r.ga += ga;
  if (gf > ga) { r.w++; r.pts += 3; } else if (gf === ga) { r.d++; r.pts += 1; } else r.l++;
}
const round = (x, n = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** n) / 10 ** n);
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
const shrink = (value, n, k = 5) => (n * value + k) / (n + k); // ramène vers 1 (la moyenne) quand il y a peu de matchs

function versionKey() {
  const r = get(`SELECT COUNT(*) AS c, MAX(updated_at) AS u FROM matches WHERE status = 'finished'`);
  const t = get('SELECT COUNT(*) AS c FROM teams');
  return `${r.c}|${r.u}|${t.c}`;
}

function build() {
  const key = versionKey();
  if (cache.key === key) return cache.model;

  const teams = all('SELECT * FROM teams WHERE id IN (SELECT home_id FROM matches UNION SELECT away_id FROM matches)');
  const ms = all(`SELECT * FROM matches WHERE status = 'finished' AND home_score IS NOT NULL ORDER BY kickoff, id`);

  // --- xG estimé : régression des buts sur les tirs cadrés / non cadrés de la saison ---
  let sxx = 0, sxy = 0, syy = 0, sxg = 0, syg = 0, sg = 0, nObs = 0;
  const parsed = ms.map((m) => {
    let st = null;
    try { st = m.stats ? JSON.parse(m.stats) : null; } catch { st = null; }
    if (st && st.h && st.a) {
      for (const [side, g] of [['h', m.home_score], ['a', m.away_score]]) {
        const on = st[side].sot, off = Math.max(0, st[side].shots - st[side].sot);
        sxx += on * on; sxy += on * off; syy += off * off; sxg += on * g; syg += off * g; sg += g; nObs++;
      }
    }
    return { m, st };
  });
  let cOn = 0.3, cOff = 0.035;
  if (nObs >= 60) {
    const det = sxx * syy - sxy * sxy;
    if (Math.abs(det) > 1e-6) {
      cOn = Math.min(0.42, Math.max(0.18, (sxg * syy - syg * sxy) / det));
      cOff = Math.min(0.08, Math.max(0.01, (syg * sxx - sxg * sxy) / det));
    }
  }
  const xgOf = (s) => cOn * s.sot + cOff * Math.max(0, s.shots - s.sot);
  if (nObs) { // recalage : total xG estimé = total buts
    let tot = 0;
    for (const { st } of parsed) if (st) tot += xgOf(st.h) + xgOf(st.a);
    if (tot > 0) { const k = sg / tot; cOn *= k; cOff *= k; }
  }

  // --- Agrégats par équipe ---
  const T = new Map(teams.map((t) => [t.id, {
    id: t.id, name: t.name, abbr: t.abbr,
    overall: newRec(), home: newRec(), away: newRec(),
    games: [], xgF: 0, xgA: 0, xgN: 0, shots: 0, sot: 0, poss: 0, possN: 0,
    cs: 0, fts: 0, btts: 0, o25: 0,
    h: { gf: 0, ga: 0, xgF: 0, xgA: 0, n: 0 }, a: { gf: 0, ga: 0, xgF: 0, xgA: 0, n: 0 },
  }]));
  const league = { n: 0, home: 0, draw: 0, away: 0, goalsH: 0, goalsA: 0, scores: new Map(), btts: 0, o25: 0 };

  for (const { m, st } of parsed) {
    const H = T.get(m.home_id), A = T.get(m.away_id);
    if (!H || !A) continue;
    const hs = m.home_score, as = m.away_score;
    league.n++; league.goalsH += hs; league.goalsA += as;
    if (hs > as) league.home++; else if (hs === as) league.draw++; else league.away++;
    if (hs > 0 && as > 0) league.btts++;
    if (hs + as > 2) league.o25++;
    const sk = `${hs}-${as}`;
    league.scores.set(sk, (league.scores.get(sk) || 0) + 1);
    const xh = st ? xgOf(st.h) : null, xa = st ? xgOf(st.a) : null;
    for (const [team, opp, gf, ga, isHome, xf, xa2, own] of [[H, A, hs, as, true, xh, xa, st && st.h], [A, H, as, hs, false, xa, xh, st && st.a]]) {
      addRec(team.overall, gf, ga);
      addRec(isHome ? team.home : team.away, gf, ga);
      const v = isHome ? team.h : team.a;
      v.gf += gf; v.ga += ga; v.n++;
      if (xf != null) { team.xgF += xf; team.xgA += xa2; team.xgN++; v.xgF += xf; v.xgA += xa2; }
      if (own) { team.shots += own.shots; team.sot += own.sot; if (own.poss) { team.poss += own.poss; team.possN++; } }
      if (ga === 0) team.cs++;
      if (gf === 0) team.fts++;
      if (gf > 0 && ga > 0) team.btts++;
      if (gf + ga > 2) team.o25++;
      team.games.push({
        matchId: m.id, date: m.kickoff, matchday: m.matchday, oppId: opp.id, home: isHome, gf, ga,
        res: gf > ga ? 'W' : gf === ga ? 'D' : 'L', xgf: round(xf), xga: round(xa2),
      });
    }
  }

  // --- Classement ---
  const table = [...T.values()].sort((x, y) =>
    y.overall.pts - x.overall.pts || (y.overall.gf - y.overall.ga) - (x.overall.gf - x.overall.ga) ||
    y.overall.gf - x.overall.gf || x.name.localeCompare(y.name, 'fr'));
  table.forEach((t, i) => { t.rank = i + 1; });
  const n = table.length;
  const tier = (rank) => (rank <= 6 ? 'top' : rank > n - 6 ? 'bottom' : 'mid');
  for (const t of table) {
    t.vs = { top: newRec(), mid: newRec(), bottom: newRec() };
    for (const g of t.games) addRec(t.vs[tier(T.get(g.oppId).rank)], g.gf, g.ga);
  }

  // --- Forces offensives / défensives pour le modèle ---
  const muH = league.n ? league.goalsH / league.n : 1.5;
  const muA = league.n ? league.goalsA / league.n : 1.2;
  const muAll = (muH + muA) / 2;
  for (const t of table) {
    const p = t.overall.p || 0;
    const blend = (g, x, cnt) => (cnt && t.xgN >= cnt * 0.8 ? 0.6 * g + 0.4 * x : g);
    const fAll = p ? blend(t.overall.gf, t.xgF, p) / p : muAll;
    const aAll = p ? blend(t.overall.ga, t.xgA, p) / p : muAll;
    const atk = shrink(fAll / muAll, p), def = shrink(aAll / muAll, p);
    const fH = t.h.n ? blend(t.h.gf, t.h.xgF, t.h.n) / t.h.n : muH;
    const aH = t.h.n ? blend(t.h.ga, t.h.xgA, t.h.n) / t.h.n : muA;
    const fA = t.a.n ? blend(t.a.gf, t.a.xgF, t.a.n) / t.a.n : muA;
    const aA = t.a.n ? blend(t.a.ga, t.a.xgA, t.a.n) / t.a.n : muH;
    t.str = {
      atkHome: 0.5 * atk + 0.5 * shrink(fH / muH, t.h.n, 4),
      defHome: 0.5 * def + 0.5 * shrink(aH / muA, t.h.n, 4),
      atkAway: 0.5 * atk + 0.5 * shrink(fA / muA, t.a.n, 4),
      defAway: 0.5 * def + 0.5 * shrink(aA / muH, t.a.n, 4),
    };
  }

  const topScores = [...league.scores.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8)
    .map(([s, c]) => ({ score: s, pct: pct(c, league.n) }));
  const model = {
    T, table, n, muH, muA,
    xgCoef: { on: round(cOn, 3), off: round(cOff, 3) },
    league: {
      played: league.n,
      homeWinPct: pct(league.home, league.n), drawPct: pct(league.draw, league.n), awayWinPct: pct(league.away, league.n),
      avgGoals: league.n ? round((league.goalsH + league.goalsA) / league.n) : null,
      avgHomeGoals: round(muH), avgAwayGoals: round(muA),
      bttsPct: pct(league.btts, league.n), over25Pct: pct(league.o25, league.n),
      topScores,
    },
  };
  cache = { key, model };
  return model;
}

// --- Vues ---------------------------------------------------------------

const recView = (r) => ({ ...r, gd: r.gf - r.ga, ppg: r.p ? round(r.pts / r.p) : null, winPct: pct(r.w, r.p) });
const formOf = (games, k = 5) => games.slice(-k).map((g) => ({ res: g.res, gf: g.gf, ga: g.ga, oppId: g.oppId, home: g.home, date: g.date }));

function streakOf(games) {
  const count = (test) => { let c = 0; for (let i = games.length - 1; i >= 0 && test(games[i]); i--) c++; return c; };
  const wins = count((g) => g.res === 'W');
  if (wins >= 2) return { type: 'wins', n: wins };
  const losses = count((g) => g.res === 'L');
  if (losses >= 2) return { type: 'losses', n: losses };
  const unbeaten = count((g) => g.res !== 'L');
  if (unbeaten >= 4) return { type: 'unbeaten', n: unbeaten };
  const winless = count((g) => g.res !== 'W');
  if (winless >= 4) return { type: 'winless', n: winless };
  return null;
}

function teamView(t, venue) {
  const p = t.overall.p;
  const out = {
    teamId: t.id, rank: t.rank,
    overall: recView(t.overall), home: recView(t.home), away: recView(t.away),
    form: formOf(t.games),
    vs: { top: recView(t.vs.top), mid: recView(t.vs.mid), bottom: recView(t.vs.bottom) },
    avg: {
      gf: p ? round(t.overall.gf / p) : null, ga: p ? round(t.overall.ga / p) : null,
      xgf: t.xgN ? round(t.xgF / t.xgN) : null, xga: t.xgN ? round(t.xgA / t.xgN) : null,
      shots: t.xgN ? round(t.shots / t.xgN, 1) : null, sot: t.xgN ? round(t.sot / t.xgN, 1) : null,
      poss: t.possN ? Math.round(t.poss / t.possN) : null,
    },
    xg: { for: round(t.xgF, 1), against: round(t.xgA, 1), n: t.xgN, finishing: t.xgN ? round(t.overall.gf - t.xgF, 1) : null },
    pct: { cleanSheet: pct(t.cs, p), failedToScore: pct(t.fts, p), btts: pct(t.btts, p), over25: pct(t.o25, p) },
    streak: streakOf(t.games),
  };
  if (venue) {
    const vg = t.games.filter((g) => g.home === (venue === 'home'));
    out.venueForm = formOf(vg);
    const v = venue === 'home' ? t.h : t.a;
    out.venueAvg = { gf: v.n ? round(v.gf / v.n) : null, ga: v.n ? round(v.ga / v.n) : null, xgf: v.n ? round(v.xgF / v.n) : null, xga: v.n ? round(v.xgA / v.n) : null };
  }
  return out;
}

function leagueView() {
  const M = build();
  return {
    table: M.table.map((t) => ({
      teamId: t.id, rank: t.rank, ...recView(t.overall),
      home: recView(t.home), away: recView(t.away), form: formOf(t.games).map((f) => f.res),
      xgf: t.xgN ? round(t.xgF / t.xgN) : null, xga: t.xgN ? round(t.xgA / t.xgN) : null,
    })),
    league: M.league,
    xgCoef: M.xgCoef,
  };
}

function teamSheet(teamId) {
  const M = build();
  const t = M.T.get(Number(teamId));
  if (!t) return null;
  const next = all(
    `SELECT id, matchday, kickoff, home_id, away_id FROM matches WHERE status IN ('scheduled','postponed') AND (home_id = ? OR away_id = ?) ORDER BY kickoff LIMIT 5`,
    t.id, t.id).map((m) => ({ matchId: m.id, matchday: m.matchday, kickoff: m.kickoff, home: m.home_id === t.id, oppId: m.home_id === t.id ? m.away_id : m.home_id, oppRank: (M.T.get(m.home_id === t.id ? m.away_id : m.home_id) || {}).rank }));
  const scores = new Map();
  t.games.forEach((g) => { const k = g.home ? `${g.gf}-${g.ga}` : `${g.ga}-${g.gf}`; scores.set(k, (scores.get(k) || 0) + 1); });
  return {
    ...teamView(t),
    homeForm: formOf(t.games.filter((g) => g.home)), awayForm: formOf(t.games.filter((g) => !g.home)),
    results: t.games.slice().reverse().map((g) => ({ ...g, oppRank: M.T.get(g.oppId).rank })),
    next,
    topScores: [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([score, c]) => ({ score, n: c })),
    teams: M.n,
  };
}

// --- Modèle de probabilités --------------------------------------------

const MAXG = 7;
function poisson(lambda) {
  const out = [Math.exp(-lambda)];
  for (let k = 1; k <= MAXG; k++) out.push((out[k - 1] * lambda) / k);
  return out;
}

function scoreMatrix(lh, la) {
  const ph = poisson(lh), pa = poisson(la);
  const rho = -0.06; // correction Dixon-Coles : un peu plus de 0-0 et de 1-1 qu'un Poisson pur
  const tau = (i, j) => (i === 0 && j === 0 ? 1 - lh * la * rho : i === 0 && j === 1 ? 1 + lh * rho : i === 1 && j === 0 ? 1 + la * rho : i === 1 && j === 1 ? 1 - rho : 1);
  const m = [];
  let sum = 0;
  for (let i = 0; i <= MAXG; i++) { m.push([]); for (let j = 0; j <= MAXG; j++) { const v = ph[i] * pa[j] * tau(i, j); m[i].push(v); sum += v; } }
  for (let i = 0; i <= MAXG; i++) for (let j = 0; j <= MAXG; j++) m[i][j] /= sum;
  return m;
}

function predict(M, homeId, awayId, odds, cfg) {
  const H = M.T.get(homeId), A = M.T.get(awayId);
  if (!H || !A || !M.league.played) return null;
  const clamp = (x) => Math.min(3.8, Math.max(0.25, x));
  const lh = clamp(M.muH * H.str.atkHome * A.str.defAway);
  const la = clamp(M.muA * A.str.atkAway * H.str.defHome);
  const mx = scoreMatrix(lh, la);
  let pH = 0, pD = 0, pA = 0, o25 = 0, btts = 0;
  const cells = [];
  for (let i = 0; i <= MAXG; i++) for (let j = 0; j <= MAXG; j++) {
    const p = mx[i][j];
    if (i > j) pH += p; else if (i === j) pD += p; else pA += p;
    if (i + j > 2) o25 += p;
    if (i > 0 && j > 0) btts += p;
    cells.push({ h: i, a: j, p });
  }
  // Probabilité de chaque score : cotes, modèle et matchs comparables croisés (server/score-odds.js)
  const so = scoreOdds.scores(lh, la, marketProbs(odds), scoreMatrix);
  for (const c of cells) c.p = so.p[c.h][c.a];
  // Espérance de points de chaque prono, avec le barème de la clique (1 / 2 / 3 / 5)
  const o = odds && odds.home ? odds : null;
  const upset = cfg ? cfg.upsetOdds : 4;
  const picks = [];
  for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5; j++) {
    let ep = 0;
    for (const c of cells) ep += c.p * basePoints(i, j, c.h, c.a, o, upset).pts;
    picks.push({ h: i, a: j, ep, p: round(so.p[i][j], 3) });
  }
  picks.sort((x, y) => (y.ep - x.ep) || (y.p - x.p));
  // On propose le meilleur prono, puis le meilleur de chaque issue (victoire, nul, défaite), puis le suivant plausible
  const sign = (c) => Math.sign(c.h - c.a);
  const best = [picks[0]];
  for (const sg of [1, 0, -1]) { const c = picks.find((x) => sign(x) === sg); if (c && !best.includes(c)) best.push(c); }
  for (const c of picks) { if (best.length >= 4) break; if (!best.includes(c) && c.p >= 0.04) best.push(c); }
  best.sort((x, y) => y.ep - x.ep);
  best.forEach((c) => { c.ep = round(c.ep, 2); });
  return {
    lambdaHome: round(lh), lambdaAway: round(la),
    p: { home: round(pH, 3), draw: round(pD, 3), away: round(pA, 3) },
    over25: round(o25, 3), btts: round(btts, 3),
    topScores: cells.sort((x, y) => y.p - x.p).slice(0, 6).map((c) => ({ h: c.h, a: c.a, p: round(c.p, 3) })),
    picks: best.slice(0, 4),
    // Grille complète, en pour mille ; `seen` : combien de fois le score est tombé sur les `similar` matchs comparables
    grid: so.p.map((row) => row.map((v) => Math.round(v * 1000))), seen: so.seen, similar: so.similar, fromMarket: so.market,
  };
}

function marketProbs(odds) {
  if (!odds || !odds.home || !odds.draw || !odds.away) return null;
  const inv = { home: 1 / odds.home, draw: 1 / odds.draw, away: 1 / odds.away };
  const s = inv.home + inv.draw + inv.away;
  return { home: round(inv.home / s, 3), draw: round(inv.draw / s, 3), away: round(inv.away / s, 3) };
}

function headToHead(homeTeam, awayTeam, homeId, awayId, exceptId = 0) {
  const cur = all(
    `SELECT kickoff, home_id, away_id, home_score, away_score FROM matches
     WHERE status = 'finished' AND id <> ? AND ((home_id = ? AND away_id = ?) OR (home_id = ? AND away_id = ?))`,
    exceptId, homeId, awayId, awayId, homeId).map((m) => ({ date: m.kickoff, homeIsHome: m.home_id === homeId, hs: m.home_score, as: m.away_score }));
  const old = all(
    `SELECT kickoff, home_ext, home_score, away_score FROM history
     WHERE (home_ext = ? AND away_ext = ?) OR (home_ext = ? AND away_ext = ?)`,
    homeTeam.ext_id, awayTeam.ext_id, awayTeam.ext_id, homeTeam.ext_id)
    .map((m) => ({ date: m.kickoff, homeIsHome: m.home_ext === homeTeam.ext_id, hs: m.home_score, as: m.away_score }));
  const games = [...cur, ...old].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 6);
  const sum = { home: 0, draw: 0, away: 0 }; // du point de vue de l'équipe qui reçoit aujourd'hui
  for (const g of games) {
    const mine = g.homeIsHome ? g.hs : g.as, theirs = g.homeIsHome ? g.as : g.hs;
    if (mine > theirs) sum.home++; else if (mine === theirs) sum.draw++; else sum.away++;
  }
  return { games, summary: sum };
}

const FR_RES = { W: 'V', D: 'N', L: 'D' };
const frForm = (arr) => arr.map((r) => FR_RES[r.res || r] || '').join('') || '–';
const fr = (x, n = 1) => (x == null ? '–' : Number(x).toFixed(n).replace('.', ','));
const recTxt = (r) => `${r.w}V ${r.d}N ${r.l}D`;

function insights(M, m, H, A, hv, av, model, market, h2h) {
  const out = [];
  const push = (weight, tone, text) => out.push({ weight, tone, text });
  // Domicile / extérieur
  if (hv.home.p >= 4) {
    if (hv.home.ppg >= 2.1) push(8, 'home', `${H.name} est très solide à domicile : ${recTxt(hv.home)} (${fr(hv.home.ppg, 2)} pt/match).`);
    else if (hv.home.ppg <= 0.9) push(8, 'away', `${H.name} peine à domicile : ${recTxt(hv.home)} seulement.`);
  }
  if (av.away.p >= 4) {
    if (av.away.ppg >= 1.8) push(8, 'away', `${A.name} voyage très bien : ${recTxt(av.away)} à l'extérieur.`);
    else if (av.away.ppg <= 0.7) push(8, 'home', `${A.name} souffre loin de ses bases : ${recTxt(av.away)} à l'extérieur.`);
  }
  // Séries
  const st = (t, v, side) => {
    if (!v.streak) return;
    const txt = { wins: `reste sur ${v.streak.n} victoires de suite`, losses: `reste sur ${v.streak.n} défaites de suite`, unbeaten: `est invaincu depuis ${v.streak.n} matchs`, winless: `n'a plus gagné depuis ${v.streak.n} matchs` }[v.streak.type];
    const good = v.streak.type === 'wins' || v.streak.type === 'unbeaten';
    push(6 + Math.min(4, v.streak.n), good ? side : (side === 'home' ? 'away' : 'home'), `${t.name} ${txt}.`);
  };
  st(H, hv, 'home'); st(A, av, 'away');
  // Contre le haut / bas de tableau
  const tier = (rank) => (rank <= 6 ? 'top' : rank > M.n - 6 ? 'bottom' : 'mid');
  const label = { top: 'le top 6', mid: 'le milieu de tableau', bottom: 'les 6 derniers' };
  const vsLine = (t, v, opp, side) => {
    const k = tier(opp.rank), r = v.vs[k];
    if (r.p < 3) return;
    if (r.w === 0) push(7, side === 'home' ? 'away' : 'home', `${t.name} n'a gagné aucun de ses ${r.p} matchs contre ${label[k]} (${recTxt(r)}).`);
    else if (r.winPct >= 70) push(7, side, `${t.name} domine ${label[k]} : ${recTxt(r)}.`);
    else if (k !== 'mid') push(3, 'neutral', `${t.name} contre ${label[k]} : ${recTxt(r)}.`);
  };
  vsLine(H, hv, A, 'home'); vsLine(A, av, H, 'away');
  // xG : sur/sous-performance
  for (const [t, v] of [[H, hv], [A, av]]) {
    if (v.xg.n >= 6 && v.xg.finishing != null) {
      if (v.xg.finishing >= 4) push(5, 'neutral', `${t.name} marque plus que ses occasions ne le disent : ${v.overall.gf} buts pour ${fr(v.xg.for)} xG estimés. Attention au retour à la normale.`);
      else if (v.xg.finishing <= -4) push(5, 'neutral', `${t.name} manque de réalisme : ${v.overall.gf} buts pour ${fr(v.xg.for)} xG estimés. Le compteur peut se débloquer.`);
    }
  }
  // Profil de buts
  const o25 = (hv.pct.over25 + av.pct.over25) / 2;
  if (hv.overall.p >= 5 && av.overall.p >= 5) {
    if (o25 >= 65) push(4, 'neutral', `Match à buts : +2,5 buts dans ${hv.pct.over25} % des matchs de ${H.name} et ${av.pct.over25} % de ceux de ${A.name}.`);
    else if (o25 <= 35) push(4, 'neutral', `Peu de buts attendus : +2,5 buts dans seulement ${hv.pct.over25} % des matchs de ${H.name} et ${av.pct.over25} % de ceux de ${A.name}.`);
    if (av.pct.failedToScore >= 40) push(3, 'home', `${A.name} reste muet dans ${av.pct.failedToScore} % de ses matchs.`);
    if (hv.pct.cleanSheet >= 45) push(3, 'home', `${H.name} garde sa cage inviolée dans ${hv.pct.cleanSheet} % de ses matchs.`);
  }
  // Face-à-face
  if (h2h.games.length >= 3) {
    const s = h2h.summary, tot = h2h.games.length;
    if (s.away === 0) push(5, 'home', `${H.name} est invaincu sur les ${tot} dernières confrontations (${s.home}V ${s.draw}N).`);
    else if (s.home === 0) push(5, 'away', `${A.name} est invaincu sur les ${tot} dernières confrontations (${s.away}V ${s.draw}N).`);
  }
  // Modèle vs bookmakers
  if (model && market) {
    const names = { home: `la victoire de ${H.name}`, draw: 'le match nul', away: `la victoire de ${A.name}` };
    let best = null;
    for (const k of ['home', 'draw', 'away']) { const d = model.p[k] - market[k]; if (!best || d > best.d) best = { k, d }; }
    if (best.d >= 0.07) push(6, best.k === 'draw' ? 'neutral' : best.k, `Le modèle croit plus que les bookmakers à ${names[best.k]} : ${Math.round(model.p[best.k] * 100)} % contre ${Math.round(market[best.k] * 100)} %.`);
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, 6).map(({ tone, text }) => ({ tone, text }));
}

function matchPreview(matchId, cfg) {
  const M = build();
  const m = get('SELECT * FROM matches WHERE id = ?', Number(matchId));
  if (!m) return null;
  const H = M.T.get(m.home_id), A = M.T.get(m.away_id);
  if (!H || !A) return null;
  const hv = teamView(H, 'home'), av = teamView(A, 'away');
  const odds = m.odds_home ? { home: m.odds_home, draw: m.odds_draw, away: m.odds_away } : null;
  const model = predict(M, m.home_id, m.away_id, odds, cfg);
  const market = marketProbs(odds);
  const h2h = headToHead(get('SELECT * FROM teams WHERE id = ?', m.home_id), get('SELECT * FROM teams WHERE id = ?', m.away_id), m.home_id, m.away_id, m.id);
  return {
    matchId: m.id, home: hv, away: av, odds, model, market, h2h,
    insights: insights(M, m, H, A, hv, av, model, market, h2h),
    league: M.league, teams: M.n,
  };
}

// --- Brief texte pour le coach IA --------------------------------------

function briefing(matchday, cfg) {
  const M = build();
  const L = M.league;
  const lines = [];
  lines.push(`## Ligue 1 — tendances de la saison (${L.played} matchs joués)`);
  lines.push(`Victoires domicile ${L.homeWinPct} % · nuls ${L.drawPct} % · victoires extérieur ${L.awayWinPct} % · ${fr(L.avgGoals, 2)} buts/match (domicile ${fr(L.avgHomeGoals, 2)}, extérieur ${fr(L.avgAwayGoals, 2)}) · les deux équipes marquent ${L.bttsPct} % · +2,5 buts ${L.over25Pct} %.`);
  lines.push(`Scores les plus fréquents : ${L.topScores.map((s) => `${s.score} (${s.pct} %)`).join(', ')}.`);
  lines.push('');
  lines.push('## Classement (rang. équipe — pts, J, V-N-D, buts pour:contre, forme des 5 derniers du plus ancien au plus récent (V = victoire, N = nul, D = défaite), xG estimé pour/contre par match)');
  for (const t of M.table) {
    const o = t.overall;
    lines.push(`${t.rank}. ${t.name} — ${o.pts} pts, ${o.p} J, ${o.w}-${o.d}-${o.l}, ${o.gf}:${o.ga}, forme ${frForm(t.games.slice(-5))}, xG ${fr(t.xgN ? t.xgF / t.xgN : null, 2)}/${fr(t.xgN ? t.xgA / t.xgN : null, 2)}`);
  }
  const ms = all('SELECT * FROM matches WHERE matchday = ? ORDER BY kickoff, id', Number(matchday));
  lines.push('');
  lines.push(`## Journée ${matchday} — fiche de chaque match`);
  const dt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  for (const m of ms) {
    const p = matchPreview(m.id, cfg);
    if (!p) continue;
    const H = M.T.get(m.home_id), A = M.T.get(m.away_id);
    const state = m.status === 'finished' ? `TERMINÉ ${m.home_score}-${m.away_score}` : m.status === 'live' ? `EN COURS ${m.home_score}-${m.away_score}` : m.status === 'postponed' ? 'REPORTÉ' : dt.format(new Date(m.kickoff));
    lines.push('');
    lines.push(`### ${H.name} (${H.rank}e) – ${A.name} (${A.rank}e) · ${state}${m.venue ? ` · ${m.venue}` : ''}`);
    if (p.odds) lines.push(`Cotes 1/N/2 : ${fr(p.odds.home, 2)} / ${fr(p.odds.draw, 2)} / ${fr(p.odds.away, 2)}${p.market ? ` (probabilités implicites ${Math.round(p.market.home * 100)} / ${Math.round(p.market.draw * 100)} / ${Math.round(p.market.away * 100)} %)` : ''}. Un score exact vaut 5 pts au lieu de 3 si la cote du résultat réel est ≥ ${fr(cfg.upsetOdds, 2)}.`);
    else lines.push('Cotes : pas encore publiées.');
    if (p.model) {
      lines.push(`Modèle Cliquebet : buts attendus ${fr(p.model.lambdaHome, 2)} – ${fr(p.model.lambdaAway, 2)} ; 1/N/2 = ${Math.round(p.model.p.home * 100)} / ${Math.round(p.model.p.draw * 100)} / ${Math.round(p.model.p.away * 100)} % ; +2,5 buts ${Math.round(p.model.over25 * 100)} % ; les deux marquent ${Math.round(p.model.btts * 100)} %.`);
      lines.push(`Scores les plus probables : ${p.model.topScores.map((s) => `${s.h}-${s.a} (${fr(s.p * 100, 1)} %)`).join(', ')}.`);
      lines.push(`Pronos au meilleur rendement (espérance de points avec le barème) : ${p.model.picks.map((s) => `${s.h}-${s.a} → ${fr(s.ep, 2)} pt`).join(', ')}.`);
    }
    const side = (t, v, where) => {
      const r = where === 'home' ? v.home : v.away;
      lines.push(`${t.name} : ${where === 'home' ? 'à domicile' : 'à l\'extérieur'} ${recTxt(r)} (${r.gf}:${r.ga}) ; forme ${frForm(v.form)} ; ${where === 'home' ? 'forme à domicile' : 'forme à l\'extérieur'} ${frForm(v.venueForm || [])} ; contre top 6 ${recTxt(v.vs.top)}, milieu ${recTxt(v.vs.mid)}, 6 derniers ${recTxt(v.vs.bottom)} ; moyennes buts ${fr(v.avg.gf, 2)} marqués / ${fr(v.avg.ga, 2)} encaissés, xG estimé ${fr(v.avg.xgf, 2)} / ${fr(v.avg.xga, 2)}, tirs ${fr(v.avg.shots)} dont ${fr(v.avg.sot)} cadrés, possession ${v.avg.poss ?? '–'} % ; cage inviolée ${v.pct.cleanSheet} %, sans marquer ${v.pct.failedToScore} %, +2,5 buts ${v.pct.over25} %.`);
    };
    side(H, p.home, 'home'); side(A, p.away, 'away');
    if (p.h2h.games.length) lines.push(`Dernières confrontations (score du point de vue de ${H.name}) : ${p.h2h.games.map((g) => `${g.date.slice(0, 4)} ${g.homeIsHome ? 'dom.' : 'ext.'} ${g.homeIsHome ? g.hs : g.as}-${g.homeIsHome ? g.as : g.hs}`).join(', ')}.`);
    if (p.insights.length) lines.push(`Points clés : ${p.insights.map((i) => i.text).join(' ')}`);
  }
  lines.push('');
  lines.push(`Note méthode : l'xG est une estimation maison calculée à partir des tirs cadrés (${fr(M.xgCoef.on, 3)} but par tir cadré) et non cadrés (${fr(M.xgCoef.off, 3)}), pas l'xG officiel d'un fournisseur.`);
  return lines.join('\n');
}

module.exports = { build, leagueView, teamSheet, matchPreview, briefing, predict, marketProbs, scoreMatrix };
