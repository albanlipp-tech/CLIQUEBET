'use strict';
// Calcul des points au coup de sifflet final. Les points de chaque prono et les totaux de chaque joueur
// sont enregistrés une fois pour toutes : les classements se lisent ensuite instantanément.
// Le traitement avance par lots (5 000 pronos) et peut être relancé sans risque : chaque lot applique
// uniquement l'écart entre l'ancien et le nouveau résultat.
const { get, all, run, tx, getConfig, getSetting } = require('./db');
const { predictionPoints, seasonPoints } = require('./scoring');

const CHUNK = Number(process.env.SCORE_CHUNK) || 5000;
const pause = () => new Promise((r) => setImmediate(r));
const isExact = (k) => k === 'exact' || k === 'upset';

// Signature du résultat : si elle change (score corrigé, cotes, barème), le match est recalculé
function signature(m, cfg) {
  if (m.status !== 'finished' || m.home_score == null || m.away_score == null) return '';
  return [m.home_score, m.away_score, m.odds_home, m.odds_draw, m.odds_away, cfg.upsetOdds, m.matchday, cfg.fanBonus, cfg.daringOdds, cfg.daringOdds2, cfg.wildGoals].join('|');
}

async function applyMatch(m, cfg, target) {
  let last = 0, touched = 0;
  for (;;) {
    const n = tx(() => {
      const rows = all('SELECT user_id, home, away, bonus, malus, fan, ht, pts, kind, hit FROM predictions WHERE match_id = ? AND user_id > ? ORDER BY user_id LIMIT ?', m.id, last, CHUNK);
      for (const p of rows) {
        const r = target ? predictionPoints(p, m, cfg) : null;
        const pts = r ? r.pts : null, kind = r ? r.kind : null, hit = r && r.malusHit ? 1 : 0;
        if (p.pts === pts && p.kind === kind && p.hit === hit) continue;
        const d = (pts || 0) - (p.pts || 0);
        const c = (k) => (kind === k ? 1 : 0) - (p.kind === k ? 1 : 0);
        const bonus = (p.bonus && isExact(kind) ? 1 : 0) - (p.bonus && isExact(p.kind) ? 1 : 0);
        run('UPDATE predictions SET pts = ?, kind = ?, hit = ? WHERE user_id = ? AND match_id = ?', pts, kind, hit, p.user_id, m.id);
        run(`INSERT INTO user_scores(user_id, pts, total, played, upset, exact, diff, result, miss, bonus_hits, malus_hits) VALUES(?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(user_id) DO UPDATE SET pts = pts + excluded.pts, total = total + excluded.total, played = played + excluded.played,
               upset = upset + excluded.upset, exact = exact + excluded.exact, diff = diff + excluded.diff, result = result + excluded.result,
               miss = miss + excluded.miss, bonus_hits = bonus_hits + excluded.bonus_hits, malus_hits = malus_hits + excluded.malus_hits`,
          p.user_id, d, d, (pts != null ? 1 : 0) - (p.pts != null ? 1 : 0), c('upset'), c('exact'), c('diff'), c('result'), c('miss'), bonus, hit - p.hit);
        if (m.matchday != null && d !== 0) {
          run('INSERT INTO user_md_scores(user_id, matchday, pts) VALUES(?,?,?) ON CONFLICT(user_id, matchday) DO UPDATE SET pts = pts + excluded.pts', p.user_id, m.matchday, d);
        } else if (m.matchday != null) {
          run('INSERT OR IGNORE INTO user_md_scores(user_id, matchday, pts) VALUES(?,?,0)', p.user_id, m.matchday);
        }
        touched++;
      }
      if (rows.length) last = rows[rows.length - 1].user_id;
      return rows.length;
    });
    if (n < CHUNK) break;
    await pause();
  }
  run('UPDATE matches SET scored_sig = ? WHERE id = ?', target, m.id);
  return touched;
}

const scoreMatch = (m, cfg = getConfig()) => applyMatch(m, cfg, signature(m, cfg));
// Retire les points d'un match (avant de changer sa journée, par exemple)
const unscoreMatch = (m, cfg = getConfig()) => applyMatch(m, cfg, '');

let busy = false;
// Traite tous les matchs dont le résultat a changé. Renvoie les matchs nouvellement notés.
async function run_() {
  if (busy) return [];
  busy = true;
  const done = [];
  try {
    const cfg = getConfig();
    for (const m of all('SELECT * FROM matches')) {
      const target = signature(m, cfg);
      if ((m.scored_sig || '') === target) continue;
      const first = !m.scored_sig;
      if (m.scored_sig && target && m.scored_sig.split('|')[6] !== String(m.matchday)) {
        // la journée du match a changé : on retire d'abord les points de l'ancienne journée
        await unscoreMatch({ ...m, matchday: Number(m.scored_sig.split('|')[6]) || null }, cfg);
      }
      await applyMatch(m, cfg, target);
      if (target && first) done.push(m);
    }
  } finally { busy = false; }
  return done;
}

// Paris de saison : ajoute (ou retire) les points à la clôture
async function applySeason(results, cfg = getConfig()) {
  let last = 0;
  for (;;) {
    const n = tx(() => {
      const rows = all('SELECT user_id, data FROM season_bets WHERE user_id > ? ORDER BY user_id LIMIT ?', last, CHUNK);
      for (const b of rows) {
        let bets = null;
        try { bets = JSON.parse(b.data); } catch { /* pari illisible : 0 point */ }
        const pts = results ? seasonPoints(bets, results, cfg.seasonPoints).total : 0;
        run(`INSERT INTO user_scores(user_id, season_pts, total) VALUES(?,?,?)
             ON CONFLICT(user_id) DO UPDATE SET total = pts + excluded.season_pts, season_pts = excluded.season_pts`, b.user_id, pts, pts);
      }
      if (rows.length) last = rows[rows.length - 1].user_id;
      return rows.length;
    });
    if (n < CHUNK) break;
    await pause();
  }
  if (!results) run('UPDATE user_scores SET total = pts, season_pts = 0 WHERE season_pts <> 0');
}

// Filet de sécurité (admin) : repart de zéro et recalcule tout
async function rebuild() {
  tx(() => {
    run('UPDATE predictions SET pts = NULL, kind = NULL, hit = 0 WHERE pts IS NOT NULL OR hit = 1');
    run('DELETE FROM user_md_scores');
    run('UPDATE user_scores SET pts = 0, season_pts = 0, total = 0, played = 0, upset = 0, exact = 0, diff = 0, result = 0, miss = 0, bonus_hits = 0, malus_hits = 0');
    run('UPDATE matches SET scored_sig = NULL');
  });
  await run_();
  const res = getSetting('season_results');
  if (res && Array.isArray(res.standings) && res.standings.length) await applySeason(res);
  return { ok: true };
}

module.exports = { run: run_, scoreMatch, unscoreMatch, applySeason, rebuild, signature };
