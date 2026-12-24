'use strict';
const provider = require('./provider-espn');
const { get, all, run, tx, getSetting, setSetting } = require('./db');
const { now, nowIso } = require('./time');
const notify = require('./notify');
const details = require('./details');
const scorer = require('./scorer');

const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
const iso = (ms) => new Date(ms).toISOString();

function upsertTeam(t) {
  const ex = get('SELECT id FROM teams WHERE ext_id = ?', t.extId);
  if (ex) {
    run('UPDATE teams SET name = ?, abbr = ?, color = ?, alt_color = ? WHERE id = ?', t.name, t.abbr, t.color, t.altColor, ex.id);
    return ex.id;
  }
  return Number(run('INSERT INTO teams(ext_id, name, abbr, color, alt_color) VALUES(?,?,?,?,?)', t.extId, t.name, t.abbr, t.color, t.altColor).lastInsertRowid);
}

function upsertEvents(events) {
  const t = now();
  let changed = 0;
  tx(() => {
    for (const ev of events) {
      const homeId = upsertTeam(ev.home);
      const awayId = upsertTeam(ev.away);
      const ex = get('SELECT * FROM matches WHERE ext_id = ?', ev.extId);
      const o = ev.odds;
      const statsJson = ev.stats ? JSON.stringify(ev.stats) : null;
      const goalsJson = ev.goals ? JSON.stringify(ev.goals) : null;
      if (!ex) {
        run(`INSERT INTO matches(ext_id, kickoff, home_id, away_id, status, home_score, away_score, clock, odds_home, odds_draw, odds_away, result_notified, stats, goals, venue, updated_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ev.extId, ev.kickoff, homeId, awayId, ev.status, ev.homeScore, ev.awayScore, ev.clock,
          o ? o.home : null, o ? o.draw : null, o ? o.away : null, 0, statsJson, goalsJson, ev.venue, nowIso());
        changed++;
        continue;
      }
      if (ex.manual) continue; // l'admin a pris la main sur ce match
      // Un match parti ne se rouvre jamais aux pronos : interruption, retard ou raté du flux, il reste verrouillé.
      // (Une vraie remise à une autre date après interruption se règle à la main dans l'admin.)
      if ((ex.status === 'live' || ex.status === 'finished') && (ev.status === 'postponed' || ev.status === 'scheduled')) {
        ev.status = ex.status; ev.kickoff = ex.kickoff; ev.homeScore = ex.home_score; ev.awayScore = ex.away_score; ev.clock = ex.status === 'live' ? 'Interrompu' : ex.clock;
      } else if (ex.status === 'scheduled' && ev.status === 'scheduled' && Date.parse(ex.kickoff) <= t && Date.parse(ev.kickoff) > Date.parse(ex.kickoff)) {
        ev.kickoff = ex.kickoff; // coup d'envoi retardé de quelques minutes : les pronos sont déjà dévoilés, on ne rouvre pas
      }
      const diff = ex.kickoff !== ev.kickoff || ex.status !== ev.status || ex.home_score !== ev.homeScore ||
        ex.away_score !== ev.awayScore || ex.clock !== ev.clock || ex.home_id !== homeId || ex.away_id !== awayId ||
        (statsJson && ex.stats !== statsJson) || (goalsJson && ex.goals !== goalsJson) || (ev.venue && ex.venue !== ev.venue);
      // Évolution du score d'un match en cours : à annoncer aux joueurs qui l'ont pronostiqué
      if (ev.status === 'live' && ev.homeScore != null && ((ex.home_score || 0) !== ev.homeScore || (ex.away_score || 0) !== ev.awayScore)) {
        run('INSERT INTO score_events(match_id, home_score, away_score, prev_home, prev_away, clock, created_at) VALUES(?,?,?,?,?,?,?)',
          ex.id, ev.homeScore, ev.awayScore, ex.home_score || 0, ex.away_score || 0, ev.clock, nowIso());
      }
      if (diff) {
        run(`UPDATE matches SET kickoff = ?, home_id = ?, away_id = ?, status = ?, home_score = ?, away_score = ?, clock = ?,
             stats = COALESCE(?, stats), goals = COALESCE(?, goals), venue = COALESCE(?, venue), updated_at = ? WHERE id = ?`,
          ev.kickoff, homeId, awayId, ev.status, ev.homeScore, ev.awayScore, ev.clock, statsJson, goalsJson, ev.venue, nowIso(), ex.id);
        changed++;
      }
      // Les cotes sont figées au coup d'envoi
      const started = ev.status === 'live' || ev.status === 'finished' || Date.parse(ev.kickoff) <= t;
      if (o && !started && (ex.odds_home !== o.home || ex.odds_draw !== o.draw || ex.odds_away !== o.away)) {
        run('UPDATE matches SET odds_home = ?, odds_draw = ?, odds_away = ? WHERE id = ?', o.home, o.draw, o.away, ex.id);
      }
    }
  });
  assignMatchdays();
  ensureDefaults();
  return changed;
}

// Regroupe les matchs en journées (le flux ne fournit pas le numéro de journée)
function assignMatchdays() {
  if (!get('SELECT 1 AS x FROM matches WHERE matchday IS NULL LIMIT 1')) return;
  tx(() => {
    const nTeams = get('SELECT COUNT(*) AS c FROM teams WHERE id IN (SELECT home_id FROM matches UNION SELECT away_id FROM matches)').c;
    const perDay = Math.max(1, Math.floor(nTeams / 2));
    if (!get('SELECT 1 AS x FROM matches WHERE matchday IS NOT NULL LIMIT 1')) {
      const ms = all('SELECT id, kickoff, home_id, away_id FROM matches ORDER BY kickoff, id');
      const groups = [];
      let cur = null;
      for (const m of ms) {
        const t = Date.parse(m.kickoff);
        if (!cur || cur.teams.has(m.home_id) || cur.teams.has(m.away_id) || cur.items.length >= perDay || t - cur.start > 4.5 * DAY) {
          cur = { start: t, teams: new Set(), items: [] };
          groups.push(cur);
        }
        cur.items.push(m);
        cur.teams.add(m.home_id); cur.teams.add(m.away_id);
      }
      // Une vraie journée contient au moins la moitié des matchs ; les matchs isolés (reports) sont replacés ensuite
      let n = 0;
      for (const g of groups) {
        if (g.items.length < Math.max(2, Math.ceil(perDay / 2)) && groups.length > 1) continue;
        n++;
        for (const m of g.items) run('UPDATE matches SET matchday = ? WHERE id = ?', n, m.id);
      }
    }
    // Matchs orphelins : la journée où aucune des deux équipes ne joue déjà, la plus proche dans le temps
    const days = all('SELECT matchday AS n, AVG(unixepoch(kickoff)) AS ts FROM matches WHERE matchday IS NOT NULL GROUP BY matchday');
    for (const m of all('SELECT * FROM matches WHERE matchday IS NULL ORDER BY kickoff')) {
      const ts = Date.parse(m.kickoff) / 1000;
      const free = days.filter((d) => !get(
        'SELECT 1 AS x FROM matches WHERE matchday = ? AND (home_id IN (?, ?) OR away_id IN (?, ?)) LIMIT 1',
        d.n, m.home_id, m.away_id, m.home_id, m.away_id));
      free.sort((a, b) => Math.abs(a.ts - ts) - Math.abs(b.ts - ts));
      const n = free.length ? free[0].n : (days.reduce((mx, d) => Math.max(mx, d.n), 0) + 1);
      if (!free.length) days.push({ n, ts });
      run('UPDATE matches SET matchday = ? WHERE id = ?', n, m.id);
    }
  });
}

function nextKickoff() {
  const r = get(`SELECT MIN(kickoff) AS k FROM matches WHERE status = 'scheduled' AND kickoff > ?`, nowIso());
  return r && r.k;
}

function ensureDefaults() {
  if (getSetting('top5_regulars') == null) {
    const ids = all(`SELECT id FROM teams WHERE name IN ('Paris SG','Marseille','Monaco','Lille','Lyon','Nice')`).map((r) => r.id);
    if (ids.length) setSetting('top5_regulars', ids);
  }
}

// Saisons précédentes : uniquement pour les confrontations directes (face-à-face)
async function syncHistory(year) {
  if (get('SELECT 1 AS x FROM history LIMIT 1')) return;
  for (const y of [year - 1, year - 2]) {
    try {
      const events = (await provider.fetchSeason(y)).filter((e) => e.status === 'finished' && e.homeScore != null);
      tx(() => events.forEach((e) => run(
        `INSERT OR REPLACE INTO history(ext_id, season, kickoff, home_ext, away_ext, home_name, away_name, home_score, away_score) VALUES(?,?,?,?,?,?,?,?,?)`,
        e.extId, y, e.kickoff, e.home.extId, e.away.extId, e.home.name, e.away.name, e.homeScore, e.awayScore)));
    } catch (e) { console.warn('[sync] historique', y, e.message); }
  }
}

let lastFull = 0, lastOdds = 0, busy = false;

async function syncSeason() {
  const year = provider.currentSeasonYear(now());
  try {
    const events = await provider.fetchSeason(year);
    if (!events.length) throw new Error('Aucun match reçu');
    upsertEvents(events);
    lastFull = now();
    await syncHistory(year);
    try { setSetting('leaders', await provider.fetchLeaders()); } catch (e) { console.warn('[sync] buteurs/passeurs indisponibles :', e.message); }
    setSetting('last_sync', { at: nowIso(), ok: true, matches: events.length, season: year });
    return { ok: true, matches: events.length };
  } catch (e) {
    lastFull = now() - 3 * HOUR + 10 * MIN; // nouvel essai dans 10 min
    setSetting('last_sync', { at: nowIso(), ok: false, error: String(e.message || e) });
    console.warn('[sync] échec :', e.message);
    return { ok: false, error: String(e.message || e) };
  }
}

let lastLogos = 0;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const t0 = now();
    if (process.env.SYNC !== 'off') {
      const t = now();
      const count = get('SELECT COUNT(*) AS c FROM matches').c;
      if (!count || t - lastFull > 3 * HOUR) {
        await syncSeason();
      } else {
        const days = new Set();
        // Matchs en cours ou imminents : rafraîchis à chaque minute
        all(`SELECT kickoff FROM matches WHERE manual = 0 AND status IN ('scheduled','live') AND kickoff BETWEEN ? AND ?`, iso(t - 4 * HOUR), iso(t + 15 * MIN))
          .forEach((m) => days.add(provider.feedDay(m.kickoff)));
        // Cotes des matchs à venir : toutes les 20 min
        if (t - lastOdds > 20 * MIN) {
          lastOdds = t;
          all(`SELECT kickoff FROM matches WHERE manual = 0 AND status = 'scheduled' AND kickoff BETWEEN ? AND ?`, iso(t), iso(t + 8 * DAY))
            .forEach((m) => days.add(provider.feedDay(m.kickoff)));
        }
        for (const d of days) {
          try { upsertEvents(await provider.fetchDay(d)); } catch (e) { console.warn('[sync] jour', d, e.message); }
        }
      }
    }
    try { require('./game').coachPlays(); } catch (e) { console.warn('[coach] prono automatique', e.message); }
    require('./weather').refresh().catch((e) => console.warn('[météo]', e.message));
    if (t0 - lastLogos > 6 * HOUR) {
      lastLogos = t0; require('./logos').refresh().catch((e) => console.warn('[logos]', e.message));
      // Ménage : sessions expirées, vieux rappels, quotas du coach périmés
      try { require('./auth').purgeSessions(); run('DELETE FROM reminders WHERE match_id IN (SELECT id FROM matches WHERE kickoff < ?)', new Date(t0 - 7 * 24 * HOUR).toISOString()); run('DELETE FROM coach_usage WHERE day < ?', new Date(t0 - 3 * 24 * HOUR).toISOString().slice(0, 10)); } catch (e) { console.warn('[ménage]', e.message); }
    }
    // Joueurs de Ligue 1 : effectifs (1 fois par jour), feuilles de match en retard, valeurs et absences si le fournisseur est activé
    try { await require('./players').tick(); } catch (e) { console.warn('[joueurs]', e.message); }
    const scored = await scorer.run();
    await require('./wagers').resolveAll();
    await notify.sendScoreUpdates();
    await notify.sendHalftime();
    await notify.sendReminders();
    await notify.sendResults(scored);
    await notify.sendRecaps();
    if (process.env.SYNC !== 'off') await details.scanHighlights();
  } catch (e) {
    console.error('[tick]', e);
  } finally {
    busy = false;
  }
}

function start() {
  tick();
  return setInterval(tick, MIN);
}

module.exports = { upsertEvents, assignMatchdays, syncSeason, tick, start, nextKickoff, ensureDefaults };
