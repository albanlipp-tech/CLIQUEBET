'use strict';
// Joueurs de Ligue 1 : effectifs complets, une ligne par joueur et par match, fiches « scout »,
// disponibilités (blessés, suspendus, hors groupe) et valeurs marchandes.
// Les lectures passent par un instantané en mémoire partagé entre tous les utilisateurs, reconstruit quand les données changent.
const { db, get, all, run, tx } = require('./db');
const { now } = require('./time');
const P = require('./players-parse');
const tm = require('./provider-transfermarkt');
const photos = require('./player-photos');
const tactics = require('./tactics');
const { HttpError } = require('./game');

const fail = (status, msg) => { throw new HttpError(status, msg); };

db.exec(`
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY,
  ext_id TEXT NOT NULL UNIQUE,
  team_id INTEGER,
  name TEXT NOT NULL,
  short TEXT,
  search TEXT NOT NULL DEFAULT '',
  pos TEXT NOT NULL DEFAULT 'M',
  num TEXT,
  born TEXT,
  birth_place TEXT,
  height INTEGER,
  weight INTEGER,
  nation TEXT,
  nation_code TEXT,
  status TEXT,
  injury TEXT,
  in_roster INTEGER NOT NULL DEFAULT 0,
  gone INTEGER NOT NULL DEFAULT 0,
  tm_id TEXT,
  market_value INTEGER,
  market_prev INTEGER,
  market_value_at TEXT,
  market_source TEXT,
  market_url TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS players_team ON players(team_id, gone);
CREATE TABLE IF NOT EXISTS player_matches (
  player_id INTEGER NOT NULL,
  match_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  home INTEGER NOT NULL DEFAULT 0,
  starter INTEGER NOT NULL DEFAULT 0,
  in_min INTEGER,
  out_min INTEGER,
  minutes INTEGER NOT NULL DEFAULT 0,
  pos TEXT,
  fine TEXT,
  num TEXT,
  goals INTEGER NOT NULL DEFAULT 0,
  pens INTEGER NOT NULL DEFAULT 0,
  assists INTEGER NOT NULL DEFAULT 0,
  shots INTEGER NOT NULL DEFAULT 0,
  sot INTEGER NOT NULL DEFAULT 0,
  fouls_c INTEGER NOT NULL DEFAULT 0,
  fouls_s INTEGER NOT NULL DEFAULT 0,
  offsides INTEGER NOT NULL DEFAULT 0,
  yc INTEGER NOT NULL DEFAULT 0,
  rc INTEGER NOT NULL DEFAULT 0,
  og INTEGER NOT NULL DEFAULT 0,
  saves INTEGER NOT NULL DEFAULT 0,
  conceded INTEGER,
  gf INTEGER,
  ga INTEGER,
  rating REAL,
  PRIMARY KEY (player_id, match_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS player_matches_match ON player_matches(match_id);
CREATE INDEX IF NOT EXISTS player_matches_team ON player_matches(team_id, match_id);
CREATE TABLE IF NOT EXISTS player_sync (
  match_id INTEGER PRIMARY KEY,
  final INTEGER NOT NULL DEFAULT 0,
  n INTEGER NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0,
  at TEXT
);
CREATE TABLE IF NOT EXISTS player_values (
  player_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (player_id, date)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS player_status (
  player_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT,
  since TEXT,
  until TEXT,
  until_text TEXT,
  missed INTEGER,
  yellows INTEGER,
  url TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (player_id, source, kind)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS player_team_sync (
  team_id INTEGER PRIMARY KEY,
  roster_at TEXT,
  values_at TEXT,
  absences_at TEXT,
  note TEXT
);
CREATE TABLE IF NOT EXISTS player_meta (k TEXT PRIMARY KEY, v TEXT);
`);

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const isoNow = () => new Date(now()).toISOString();
const today = () => isoNow().slice(0, 10);
const MANUAL = 'Saisie manuelle';
const POS = { G: 'Gardien', D: 'Défenseur', M: 'Milieu', A: 'Attaquant' };
const POS_PL = { G: 'gardiens', D: 'défenseurs', M: 'milieux', A: 'attaquants' };
const KINDS = ['blesse', 'suspendu', 'incertain', 'autre', 'menace'];

// --- Version des données : toute écriture l'incrémente, l'instantané en mémoire suit -----------------------------
let localRev = null, revAt = 0, snap = null;
function bump() {
  run(`INSERT INTO player_meta(k, v) VALUES('rev', '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1`);
  revAt = 0; qcache.clear();
}
function rev() { // relue au plus toutes les 2 s (un autre processus, comme le script de rattrapage, peut écrire)
  const t = Date.now();
  if (localRev == null || t - revAt > 2000) { const r = get(`SELECT v FROM player_meta WHERE k = 'rev'`); localRev = r ? r.v : '0'; revAt = t; }
  return localRev;
}
const qcache = new Map(); // réponses compactes déjà calculées pour la version courante
function cached(key, fn) {
  const S = snapshot();
  const k = `${S.key}|${key}`;
  if (qcache.has(k)) return qcache.get(k);
  if (qcache.size > 400) qcache.clear();
  const v = fn(S);
  qcache.set(k, v);
  return v;
}

// --- Effectifs --------------------------------------------------------------------------------------------------
/** Enregistre l'effectif officiel d'un club. Un joueur déjà connu ailleurs change de club ; un joueur absent de la liste est marqué « parti ». */
function applyRoster(teamId, list, at = isoNow()) {
  if (!Array.isArray(list) || list.length < 11) return { skipped: true, n: list ? list.length : 0 }; // liste vide ou tronquée : on ne touche à rien
  return tx(() => {
    let added = 0, moved = 0, gone = 0;
    const seen = new Set();
    for (const p of list) {
      seen.add(p.ext);
      const cur = get('SELECT id, team_id FROM players WHERE ext_id = ?', p.ext);
      if (!cur) {
        run(`INSERT INTO players(ext_id, team_id, name, short, search, pos, num, born, birth_place, height, weight, nation, nation_code, status, injury, in_roster, gone, updated_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,0,?)`,
        p.ext, teamId, p.name, p.short, P.norm(p.name), p.pos, p.num, p.born, p.birthPlace, p.height, p.weight, p.nation, p.nationCode, p.status, p.injury, at);
        added++;
      } else {
        if (cur.team_id !== teamId) moved++;
        run(`UPDATE players SET team_id = ?, name = ?, short = ?, search = ?, pos = ?, num = COALESCE(?, num), born = COALESCE(?, born), birth_place = COALESCE(?, birth_place),
               height = COALESCE(?, height), weight = COALESCE(?, weight), nation = COALESCE(?, nation), nation_code = COALESCE(?, nation_code),
               status = ?, injury = ?, in_roster = 1, gone = 0, updated_at = ? WHERE id = ?`,
        teamId, p.name, p.short, P.norm(p.name), p.pos, p.num, p.born, p.birthPlace, p.height, p.weight, p.nation, p.nationCode, p.status, p.injury, at, cur.id);
      }
    }
    for (const p of list) if (p.photo) { const row = get('SELECT id FROM players WHERE ext_id = ?', p.ext); if (row) photos.hint(row.id, p.photo); }
    run(`UPDATE players SET in_roster = 0 WHERE team_id = ? AND gone = 0 AND ext_id NOT IN (${list.map(() => '?').join(',')})`, teamId, ...list.map((p) => p.ext));
    gone = markGone(teamId, at);
    run(`INSERT INTO player_team_sync(team_id, roster_at) VALUES(?, ?) ON CONFLICT(team_id) DO UPDATE SET roster_at = excluded.roster_at`, teamId, at);
    bump();
    return { n: list.length, added, moved, gone };
  });
}

// Joueur hors de l'effectif officiel du club : « parti », sauf s'il figure encore sur une des 3 dernières feuilles de match (jeune non listé par le fournisseur)
function markGone(teamId, at = isoNow()) {
  const recent = new Set(all(`SELECT DISTINCT player_id FROM player_matches WHERE team_id = ? AND match_id IN
    (SELECT id FROM matches WHERE status = 'finished' AND (home_id = ? OR away_id = ?) ORDER BY kickoff DESC LIMIT 3)`, teamId, teamId, teamId).map((r) => r.player_id));
  let n = 0;
  for (const o of all('SELECT id FROM players WHERE team_id = ? AND gone = 0 AND in_roster = 0', teamId)) {
    if (recent.has(o.id)) continue;
    run('UPDATE players SET gone = 1, updated_at = ? WHERE id = ?', at, o.id);
    n++;
  }
  return n;
}

// --- Lignes de match --------------------------------------------------------------------------------------------
/**
 * Enregistre la feuille d'un match (résultat de players-parse.linesFromSummary) : une ligne par joueur convoqué.
 * Appelée à chaque rafraîchissement du détail d'un match (direct compris) et par le rattrapage.
 */
function recordMatch(m, parsed) {
  if (!m || !parsed || !Array.isArray(parsed.lines)) return { n: 0 };
  const ext = new Map(all('SELECT id, ext_id FROM teams WHERE id IN (?, ?)', m.home_id, m.away_id).map((t) => [String(t.ext_id), t.id]));
  const lines = parsed.lines.filter((l) => ext.has(String(l.teamExt)));
  const final = m.status === 'finished' && parsed.final ? 1 : 0;
  if (!lines.length) {
    run(`INSERT INTO player_sync(match_id, final, n, tries, at) VALUES(?, 0, 0, 1, ?) ON CONFLICT(match_id) DO UPDATE SET tries = tries + 1, at = excluded.at`, m.id, isoNow());
    return { n: 0 };
  }
  return tx(() => {
    const at = isoNow();
    const keep = new Set();
    for (const l of lines) {
      const teamId = ext.get(String(l.teamExt));
      const home = teamId === m.home_id ? 1 : 0;
      let pl = get('SELECT id, pos, in_roster FROM players WHERE ext_id = ?', l.ext);
      if (!pl) { // joueur absent des effectifs connus (jeune, joueur parti depuis) : créé à partir de la feuille de match
        const r = run(`INSERT INTO players(ext_id, team_id, name, search, pos, num, in_roster, gone, updated_at) VALUES(?,?,?,?,?,?,0,0,?)`, l.ext, teamId, l.name, P.norm(l.name), l.pos || 'M', l.num, at);
        pl = { id: Number(r.lastInsertRowid), pos: l.pos || 'M', in_roster: 0 };
      }
      keep.add(pl.id);
      const score = final && m.home_score != null && m.away_score != null ? { h: m.home_score, a: m.away_score } : parsed.score;
      const gf = home ? score.h : score.a, ga = home ? score.a : score.h;
      const pos = l.pos || pl.pos || 'M';
      const rating = P.rate({ ...l, gf, ga }, pos);
      run(`INSERT INTO player_matches(player_id, match_id, team_id, home, starter, in_min, out_min, minutes, pos, fine, num, goals, pens, assists, shots, sot, fouls_c, fouls_s, offsides, yc, rc, og, saves, conceded, gf, ga, rating)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(player_id, match_id) DO UPDATE SET team_id = excluded.team_id, home = excluded.home, starter = excluded.starter, in_min = excluded.in_min, out_min = excluded.out_min,
             minutes = excluded.minutes, pos = excluded.pos, fine = excluded.fine, num = excluded.num, goals = excluded.goals, pens = excluded.pens, assists = excluded.assists, shots = excluded.shots,
             sot = excluded.sot, fouls_c = excluded.fouls_c, fouls_s = excluded.fouls_s, offsides = excluded.offsides, yc = excluded.yc, rc = excluded.rc, og = excluded.og, saves = excluded.saves,
             conceded = excluded.conceded, gf = excluded.gf, ga = excluded.ga, rating = excluded.rating`,
      pl.id, m.id, teamId, home, l.starter ? 1 : 0, l.inMin, l.outMin, l.minutes, pos, l.fine, l.num, l.goals, l.pens, l.assists, l.shots, l.sot, l.foulsC, l.foulsS, l.offsides, l.yc, l.rc, l.og, l.saves, l.conceded, gf, ga, rating);
    }
    for (const o of all('SELECT player_id FROM player_matches WHERE match_id = ?', m.id)) if (!keep.has(o.player_id)) run('DELETE FROM player_matches WHERE match_id = ? AND player_id = ?', m.id, o.player_id);
    for (const teamId of [m.home_id, m.away_id]) if (get('SELECT roster_at FROM player_team_sync WHERE team_id = ? AND roster_at IS NOT NULL', teamId)) markGone(teamId, at);
    run(`INSERT INTO player_sync(match_id, final, n, tries, at) VALUES(?, ?, ?, 1, ?) ON CONFLICT(match_id) DO UPDATE SET final = excluded.final, n = excluded.n, tries = tries + 1, at = excluded.at`, m.id, final, lines.length, at);
    bump();
    return { n: lines.length, final: !!final };
  });
}

// Matchs terminés dont la feuille n'est pas encore enregistrée (du plus récent au plus ancien)
const pendingMatches = (limit = 3) => all(
  `SELECT m.* FROM matches m LEFT JOIN player_sync s ON s.match_id = m.id
   WHERE m.status = 'finished' AND m.ext_id IS NOT NULL AND (s.match_id IS NULL OR (s.final = 0 AND s.tries < 6)) ORDER BY m.kickoff DESC LIMIT ?`, limit);

/** Rattrapage : télécharge le résumé des matchs terminés sans lignes. `fetchSummary(extId)` renvoie le résumé brut du fournisseur. */
async function backfill({ limit = 3, delayMs = 300, fetchSummary, log } = {}) {
  const provider = require('./provider-espn');
  const fetcher = fetchSummary || provider.fetchSummary;
  const out = { matches: 0, lines: 0, errors: 0 };
  const todo = pendingMatches(limit);
  for (const m of todo) {
    try {
      const r = recordMatch(m, P.linesFromSummary(await fetcher(m.ext_id)));
      out.matches++; out.lines += r.n;
      if (log) log(`J${m.matchday} match ${m.id} : ${r.n} lignes`);
    } catch (e) {
      out.errors++;
      run(`INSERT INTO player_sync(match_id, final, n, tries, at) VALUES(?, 0, 0, 1, ?) ON CONFLICT(match_id) DO UPDATE SET tries = tries + 1, at = excluded.at`, m.id, isoNow());
      if (log) log(`match ${m.id} : ${e.message}`);
    }
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
  }
  out.left = pendingMatches(1000).length;
  return out;
}

// --- Valeurs marchandes et indisponibilités ---------------------------------------------------------------------
const squadOf = (teamId) => all('SELECT id, name, num, born, tm_id AS tmId FROM players WHERE team_id = ? AND gone = 0', teamId);

function setValue(playerId, value, { date = today(), source = MANUAL, url = null, prev } = {}) {
  const p = get('SELECT id, market_value, market_value_at FROM players WHERE id = ?', playerId);
  if (!p) fail(404, 'Joueur introuvable.');
  if (value == null) {
    run('UPDATE players SET market_value = NULL, market_prev = NULL, market_value_at = NULL, market_source = NULL WHERE id = ?', playerId);
    run('DELETE FROM player_values WHERE player_id = ?', playerId);
  } else {
    const v = Math.round(Number(value));
    if (!Number.isFinite(v) || v <= 0 || v > 5e8) fail(400, 'Valeur invalide (en euros, entre 1 et 500 millions).');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, 'Date invalide (AAAA-MM-JJ).');
    // valeur précédente : celle donnée par la source, sinon l'ancienne valeur si elle change
    const before = prev !== undefined ? prev : (p.market_value != null && p.market_value !== v ? p.market_value : undefined);
    if (!p.market_value_at || date >= p.market_value_at) {
      run(`UPDATE players SET market_value = ?, market_value_at = ?, market_source = ?, market_url = COALESCE(?, market_url)${before !== undefined ? ', market_prev = ?' : ''} WHERE id = ?`,
        ...[v, date, source, url, ...(before !== undefined ? [before] : []), playerId]);
    }
    run('INSERT INTO player_values(player_id, date, value) VALUES(?,?,?) ON CONFLICT(player_id, date) DO UPDATE SET value = excluded.value', playerId, date, v);
  }
  bump();
  return { ok: true };
}

/** Applique l'effectif lu chez le fournisseur de valeurs à un club. Seuls les joueurs rapprochés sans ambiguïté reçoivent une valeur. */
function applyValues(teamId, squad, { date = today(), source = tm.NAME } = {}) {
  return tx(() => {
    const { pairs, unmatched } = tm.matchPlayers(squad, squadOf(teamId));
    let valued = 0;
    for (const [t, o] of pairs) {
      run('UPDATE players SET tm_id = ?, market_url = ? WHERE id = ?', t.tmId, t.url, o.id);
      if (t.value) { setValue(o.id, t.value, { date, source, url: t.url, prev: t.prev || undefined }); valued++; }
    }
    run(`INSERT INTO player_team_sync(team_id, values_at) VALUES(?, ?) ON CONFLICT(team_id) DO UPDATE SET values_at = excluded.values_at`, teamId, isoNow());
    bump();
    return { read: squad.length, matched: pairs.length, valued, unmatched: unmatched.map((u) => u.name) };
  });
}

/** Applique la page « blessures et suspensions » d'un club : remplace les statuts de cette source pour ce club. */
function applyAbsences(teamId, parsed, { source = tm.NAME } = {}) {
  return tx(() => {
    const at = isoNow();
    const ours = squadOf(teamId);
    run('DELETE FROM player_status WHERE source = ? AND player_id IN (SELECT id FROM players WHERE team_id = ?)', source, teamId);
    const a = tm.matchPlayers(parsed.absences || [], ours);
    for (const [t, o] of a.pairs) {
      run(`INSERT INTO player_status(player_id, source, kind, reason, since, until, until_text, missed, url, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(player_id, source, kind) DO UPDATE SET reason = excluded.reason, since = excluded.since, until = excluded.until, until_text = excluded.until_text, missed = excluded.missed, url = excluded.url, updated_at = excluded.updated_at`,
      o.id, source, t.kind, t.reason, t.since, t.until, t.untilText, t.missed, t.url, at);
      if (!o.tmId) run('UPDATE players SET tm_id = ? WHERE id = ?', t.tmId, o.id);
    }
    const r = tm.matchPlayers(parsed.risks || [], ours);
    for (const [t, o] of r.pairs) {
      run(`INSERT INTO player_status(player_id, source, kind, reason, yellows, url, updated_at) VALUES(?,?,'menace',?,?,?,?)
           ON CONFLICT(player_id, source, kind) DO UPDATE SET reason = excluded.reason, yellows = excluded.yellows, url = excluded.url, updated_at = excluded.updated_at`,
      o.id, source, t.yellows ? `${t.yellows} cartons jaunes cette saison` : 'Risque de suspension', t.yellows, t.url, at);
    }
    run(`INSERT INTO player_team_sync(team_id, absences_at) VALUES(?, ?) ON CONFLICT(team_id) DO UPDATE SET absences_at = excluded.absences_at`, teamId, at);
    bump();
    return { absences: a.pairs.length, risks: r.pairs.length, unmatched: [...a.unmatched, ...r.unmatched].map((u) => u.name) };
  });
}

/** Statut saisi à la main par l'admin (kind nul : on retire la saisie manuelle). */
function setStatus(playerId, body) {
  if (!get('SELECT id FROM players WHERE id = ?', playerId)) fail(404, 'Joueur introuvable.');
  run('DELETE FROM player_status WHERE player_id = ? AND source = ?', playerId, MANUAL);
  const kind = body && body.kind;
  if (kind) {
    if (!KINDS.includes(kind) || kind === 'menace') fail(400, 'Statut inconnu (blesse, suspendu, incertain ou autre).');
    const d = (v) => (v == null || v === '' ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : fail(400, 'Date invalide (AAAA-MM-JJ).'));
    run(`INSERT INTO player_status(player_id, source, kind, reason, since, until, until_text, missed, updated_at) VALUES(?,?,?,?,?,?,?,?,?)`,
      playerId, MANUAL, kind, String(body.reason || '').trim().slice(0, 80) || null, d(body.since), d(body.until), String(body.untilText || '').trim().slice(0, 40) || null,
      body.missed != null && body.missed !== '' ? Math.max(0, Math.min(99, Number(body.missed) || 0)) : null, isoNow());
  }
  bump();
  return { ok: true };
}

/**
 * Import manuel de valeurs : texte « nom;club;valeur » (une ligne par joueur ; séparateur ; , ou tabulation) ou liste d'objets { name, club, value }.
 * La valeur accepte « 4000000 », « 4 M », « 4,5 M€ », « 200 k ». Un nom ambigu ou inconnu n'est jamais deviné : il ressort dans `unmatched`.
 */
function importValues(input, { date = today(), source = MANUAL } = {}) {
  let rows = [];
  if (Array.isArray(input)) rows = input.map((r) => [r.name, r.club, r.value]);
  else rows = String(input || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(nom|name)\s*[;,\t]/i.test(l)).map((l) => (/[;\t]/.test(l) ? l.split(/\s*[;\t]\s*/) : l.split(/\s*,\s*/).slice(0, 3)));
  if (rows.length > 2000) fail(400, 'Import trop long (2 000 lignes au plus).');
  const teams = all('SELECT id, name, abbr FROM teams');
  const teamOf = (label) => {
    const k = P.norm(label);
    if (!k) return null;
    const hit = teams.filter((t) => P.norm(t.name) === k || P.norm(t.abbr) === k);
    if (hit.length === 1) return hit[0].id;
    const part = teams.filter((t) => P.norm(t.name).includes(k) || k.includes(P.norm(t.name)));
    return part.length === 1 ? part[0].id : null;
  };
  const amount = (v) => {
    if (typeof v === 'number') return v;
    const s = String(v || '').trim();
    if (/^\d[\d\s.]*$/.test(s)) return Number(s.replace(/[\s.]/g, ''));
    return tm.parseValue(/€/.test(s) ? s : `${s} €`);
  };
  const out = { updated: 0, unmatched: [] };
  tx(() => {
    for (const [name, club, value] of rows) {
      const v = amount(value);
      const teamId = club ? teamOf(club) : null;
      const cands = name ? all(`SELECT id FROM players WHERE search = ? AND gone = 0${teamId ? ' AND team_id = ?' : ''}`, ...[P.norm(name), ...(teamId ? [teamId] : [])]) : [];
      if (!v || v <= 0 || cands.length !== 1 || (club && !teamId)) { out.unmatched.push(String(name || '').slice(0, 60)); continue; }
      setValue(cands[0].id, v, { date, source });
      out.updated++;
    }
  });
  return out;
}

// --- Instantané de la saison ------------------------------------------------------------------------------------
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const fr = (x, n = 1) => (x == null ? '–' : Number(x).toFixed(n).replace('.', ','));
const eur = (v) => (v == null ? '–' : v >= 1e6 ? `${fr(v / 1e6, v % 1e6 === 0 ? 0 : v >= 1e7 ? 0 : 1)} M€` : v >= 1e3 ? `${Math.round(v / 1e3)} k€` : `${v} €`);
const nth = (n) => (n === 1 ? '1er' : `${n}e`);
const plural = (n, one, many) => `${n} ${n > 1 ? many || `${one}s` : one}`;
const ageOf = (born, t) => { if (!born) return null; const b = new Date(born), d = new Date(t); let a = d.getUTCFullYear() - b.getUTCFullYear(); if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) a--; return a >= 14 && a < 50 ? a : null; };

// Indicateurs classés par poste. `low` : plus c'est bas, mieux c'est.
const METRICS = {
  rating: { label: 'Note Cliquebet', n: 1 },
  g90: { label: 'Buts / 90 min', n: 2 }, a90: { label: 'Passes décisives / 90 min', n: 2 }, ga90: { label: 'Buts + passes / 90 min', n: 2 },
  sh90: { label: 'Tirs / 90 min', n: 1 }, sot90: { label: 'Tirs cadrés / 90 min', n: 1 }, conv: { label: 'Tirs convertis en but', n: 0, pct: true },
  fs90: { label: 'Fautes subies / 90 min', n: 1 }, fc90: { label: 'Fautes commises / 90 min', n: 1, low: true }, cards90: { label: 'Cartons / 90 min', n: 2, low: true },
  sv90: { label: 'Arrêts / 90 min', n: 1 }, svp: { label: 'Tirs cadrés arrêtés', n: 0, pct: true }, gc90: { label: 'Buts encaissés / 90 min', n: 2, low: true },
  cs: { label: 'Matchs sans encaisser', n: 0, pct: true },
};
const BY_POS = { A: ['rating', 'g90', 'a90', 'sh90', 'sot90', 'conv'], M: ['rating', 'ga90', 'a90', 'sh90', 'fs90', 'fc90'], D: ['rating', 'cs', 'gc90', 'fc90', 'ga90', 'cards90'], G: ['rating', 'sv90', 'svp', 'gc90', 'cs'] };

const zero = () => ({ sheets: 0, apps: 0, starts: 0, subIn: 0, minutes: 0, goals: 0, pens: 0, assists: 0, shots: 0, sot: 0, foulsC: 0, foulsS: 0, offsides: 0, yc: 0, rc: 0, og: 0, saves: 0, conceded: 0, cs: 0, n60: 0, subGoals: 0, rs: 0, rm: 0 });
function add(a, l) {
  a.sheets++;
  if (!l.minutes) return a;
  a.apps++; a.starts += l.starter; a.subIn += l.starter ? 0 : 1; a.minutes += l.minutes;
  a.goals += l.goals; a.pens += l.pens; a.assists += l.assists; a.shots += l.shots; a.sot += l.sot; a.foulsC += l.fouls_c; a.foulsS += l.fouls_s;
  a.offsides += l.offsides; a.yc += l.yc; a.rc += l.rc; a.og += l.og; a.saves += l.saves; a.conceded += l.conceded || 0;
  if (l.minutes >= 60) { a.n60++; if ((l.conceded || 0) === 0) a.cs++; }
  if (!l.starter) a.subGoals += l.goals;
  if (l.rating != null) { a.rs += l.rating * l.minutes; a.rm += l.minutes; }
  return a;
}
function derive(a) { // par 90 minutes et ratios
  const p90 = (x) => (a.minutes ? r2((x * 90) / a.minutes) : null);
  return {
    rating: a.rm ? r2(a.rs / a.rm) : null, // moyenne pondérée par les minutes jouées
    g90: p90(a.goals), a90: p90(a.assists), ga90: p90(a.goals + a.assists), sh90: p90(a.shots), sot90: p90(a.sot),
    conv: a.shots >= 8 ? Math.round((a.goals / a.shots) * 100) : null, acc: a.shots >= 8 ? Math.round((a.sot / a.shots) * 100) : null,
    fs90: p90(a.foulsS), fc90: p90(a.foulsC), cards90: p90(a.yc + a.rc), sv90: p90(a.saves),
    svp: a.saves + a.conceded >= 5 ? Math.round((a.saves / (a.saves + a.conceded)) * 100) : null, gc90: p90(a.conceded),
    cs: a.n60 >= 3 ? Math.round((a.cs / a.n60) * 100) : null,
  };
}

// Règle de Ligue 1 : 3 avertissements sur une période de 10 matchs = 1 match de suspension. Estimation de l'app à partir des seuls matchs
// de championnat (les autres compétitions et les décisions de la commission de discipline ne sont pas connues).
function yellowWatch(teamMatchIds, byMatch) {
  let cards = []; let suspendedAfter = -1;
  teamMatchIds.forEach((id, i) => {
    const l = byMatch.get(id);
    if (!l || !l.yc || l.rc) return;
    cards = cards.filter((k) => i - k < 10);
    cards.push(i);
    if (cards.length >= 3) { suspendedAfter = i; cards = []; }
  });
  const last = teamMatchIds.length - 1;
  const live = cards.filter((k) => last + 1 - k < 10); // encore dans la fenêtre au prochain match
  return { suspended: suspendedAfter === last && last >= 0, count: live.length };
}

function snapshot() {
  const key = rev();
  if (snap && snap.key === key && now() - snap.at < 10 * MIN) return snap;
  const t = now();
  const teams = new Map(all('SELECT id, name, abbr FROM teams').map((x) => [x.id, x]));
  const matches = new Map(all(`SELECT m.id, m.matchday, m.kickoff, m.home_id, m.away_id, m.status, m.home_score, m.away_score, s.final FROM matches m JOIN player_sync s ON s.match_id = m.id WHERE s.n > 0`).map((m) => [m.id, m]));
  const players = new Map();
  const faces = photos.map();
  for (const p of all('SELECT * FROM players')) players.set(p.id, { ...p, lines: [], age: ageOf(p.born, t), photo: faces.get(p.id) || null });
  for (const l of all('SELECT * FROM player_matches')) {
    const p = players.get(l.player_id), m = matches.get(l.match_id);
    if (!p || !m) continue;
    l.m = m;
    p.lines.push(l);
  }
  // Matchs terminés de chaque club (avec feuille de match), du plus ancien au plus récent
  const teamMatches = new Map();
  for (const m of [...matches.values()].filter((x) => x.status === 'finished').sort((a, b) => (a.kickoff < b.kickoff ? -1 : a.kickoff > b.kickoff ? 1 : a.id - b.id))) {
    for (const id of [m.home_id, m.away_id]) { if (!teamMatches.has(id)) teamMatches.set(id, []); teamMatches.get(id).push(m.id); }
  }
  const rounds = Math.max(0, ...[...teamMatches.values()].map((x) => x.length));
  const threshold = Math.max(90, Math.round(rounds * 90 * 0.25)); // un quart du temps de jeu possible, 90 min au moins

  for (const p of players.values()) {
    p.lines.sort((a, b) => (a.m.kickoff < b.m.kickoff ? -1 : a.m.kickoff > b.m.kickoff ? 1 : 0));
    p.agg = p.lines.reduce(add, zero());
    p.d = derive(p.agg);
    p.eligible = p.agg.minutes >= threshold;
    const fines = new Map();
    for (const l of p.lines) if (l.starter && l.fine) fines.set(l.fine, (fines.get(l.fine) || 0) + 1);
    p.posLabel = [...fines.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || POS[p.pos] || 'Joueur';
    p.played = p.lines.filter((l) => l.minutes > 0);
  }

  // Rangs et centiles parmi les joueurs du même poste ayant assez joué
  const pools = { G: [], D: [], M: [], A: [] };
  for (const p of players.values()) if (p.eligible && !p.gone && pools[p.pos]) pools[p.pos].push(p);
  const dist = {};
  for (const pos of Object.keys(pools)) {
    dist[pos] = {};
    for (const k of BY_POS[pos]) {
      const vals = pools[pos].map((p) => p.d[k]).filter((v) => v != null);
      const mean = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
      const sd = vals.length ? Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length) || 1 : 1;
      dist[pos][k] = { vals, mean, sd };
    }
  }
  const rankOf = (p, k) => {
    const D = dist[p.pos] && dist[p.pos][k];
    const v = p.d[k];
    if (!D || v == null || !p.eligible || D.vals.length < 5) return null;
    const low = !!METRICS[k].low;
    const better = D.vals.filter((x) => (low ? x < v : x > v)).length;
    const equal = D.vals.filter((x) => x === v).length;
    return { rank: better + 1, of: D.vals.length, pct: Math.round(((D.vals.length - better - equal / 2) / D.vals.length) * 100) };
  };

  // Disponibilités : statuts officiels (fournisseur ou saisie) + dérivés des feuilles de match
  const official = new Map();
  for (const s of all('SELECT * FROM player_status')) {
    const stale = s.source !== MANUAL && Date.parse(s.updated_at) < t - 10 * DAY; // source non rafraîchie depuis 10 jours : on n'affiche plus
    const over = s.until && Date.parse(s.until) < t - 3 * DAY;
    if (stale || over) continue;
    if (!official.has(s.player_id)) official.set(s.player_id, []);
    official.get(s.player_id).push(s);
  }
  for (const p of players.values()) {
    const ids = p.team_id && !p.gone ? teamMatches.get(p.team_id) || [] : [];
    const mine = new Map(p.lines.filter((l) => l.team_id === p.team_id).map((l) => [l.match_id, l]));
    const st = { official: (official.get(p.id) || []).sort((a, b) => (a.source === MANUAL ? -1 : 1) - (b.source === MANUAL ? -1 : 1)), out: 0, red: null, yellow: null };
    p.teamPlayed = ids.length;
    p.regular = ids.length >= 3 && p.lines.filter((l) => l.team_id === p.team_id && l.starter && l.m.status === 'finished').length >= ids.length / 2;
    if (ids.length && mine.size) {
      for (let i = ids.length - 1; i >= 0 && !mine.has(ids[i]); i--) st.out++;
      const last = mine.get(ids[ids.length - 1]);
      if (last && last.rc) st.red = { matchId: last.match_id, matchday: last.m.matchday };
      const y = yellowWatch(ids, mine);
      if (y.suspended && !st.red) st.yellow = { suspended: true };
      else if (y.count >= 2) st.yellow = { suspended: false, count: y.count };
    }
    p.st = st;
    p.status = statusOf(p);
  }
  snap = { key, at: t, teams, matches, players, teamMatches, rounds, threshold, dist, rankOf };
  return snap;
}

const KIND_LABEL = { blesse: 'Blessé', suspendu: 'Suspendu', incertain: 'Incertain', autre: 'Absent', menace: 'Sous la menace', hors: 'Hors groupe' };
const dfr = (iso) => (iso ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: undefined, timeZone: 'UTC' }).format(new Date(iso)).replace('.', '') : null);
/** Statut principal d'un joueur : officiel d'abord, puis estimations de l'app. `est` = estimation, pas une information officielle. */
function statusOf(p) {
  const o = p.st.official.find((s) => s.kind !== 'menace');
  if (o) {
    const back = o.until ? `retour estimé le ${dfr(o.until)}` : o.until_text ? `retour : ${o.until_text}` : null;
    return { kind: o.kind, label: KIND_LABEL[o.kind], reason: o.reason, since: o.since, until: o.until, untilText: o.until_text, missed: o.missed, back, source: o.source, url: o.url, at: o.updated_at.slice(0, 10), est: false };
  }
  if (p.st.red) return { kind: 'suspendu', label: 'Suspension probable', reason: `Carton rouge à la ${nth(p.st.red.matchday)} journée`, est: true };
  if (p.st.yellow && p.st.yellow.suspended) return { kind: 'suspendu', label: 'Suspension probable', reason: '3 cartons jaunes sur une période de 10 matchs', est: true };
  if (p.st.out > 0) return { kind: 'hors', label: 'Hors groupe', reason: p.st.out > 1 ? `absent des ${p.st.out} dernières feuilles de match` : 'absent de la dernière feuille de match', n: p.st.out, est: true };
  const m = p.st.official.find((s) => s.kind === 'menace');
  if (m) return { kind: 'menace', label: 'Sous la menace', reason: m.reason, source: m.source, url: m.url, at: m.updated_at.slice(0, 10), est: false };
  if (p.st.yellow) return { kind: 'menace', label: 'Sous la menace', reason: `${p.st.yellow.count} jaunes sur les 9 derniers matchs du club, le prochain vaut suspension`, est: true };
  return null;
}

// --- Vues -------------------------------------------------------------------------------------------------------
const brief = (p) => ({
  id: p.id, name: p.name, teamId: p.team_id, pos: p.pos, num: p.num, age: p.age, gone: p.gone ? 1 : undefined,
  apps: p.agg.apps, starts: p.agg.starts, min: p.agg.minutes, g: p.agg.goals, a: p.agg.assists, sh: p.agg.shots, sv: p.agg.saves, yc: p.agg.yc, rc: p.agg.rc,
  r: p.eligible ? p.d.rating : null, value: p.market_value, st: p.status ? p.status.kind : undefined, ph: p.photo ? p.photo.small : undefined,
});
const SORTS = {
  goals: (p) => [p.agg.goals, p.agg.assists, -p.agg.minutes], assists: (p) => [p.agg.assists, p.agg.goals, -p.agg.minutes], ga: (p) => [p.agg.goals + p.agg.assists, p.agg.goals, -p.agg.minutes],
  minutes: (p) => [p.agg.minutes, p.agg.starts, 0], rating: (p) => [p.eligible && p.d.rating != null ? p.d.rating : -1, p.agg.minutes, 0], value: (p) => [p.market_value || -1, p.agg.minutes, 0],
  shots: (p) => [p.agg.shots, p.agg.sot, 0], saves: (p) => [p.agg.saves, p.agg.minutes, 0], cards: (p) => [p.agg.yc + 2 * p.agg.rc, p.agg.rc, -p.agg.minutes], age: (p) => [p.age == null ? -1 : -p.age, 0, 0],
};
const order = (list, sort) => {
  const f = SORTS[sort] || SORTS.goals;
  return list.map((p) => [p, f(p)]).sort((x, y) => (y[1][0] - x[1][0]) || (y[1][1] - x[1][1]) || (y[1][2] - x[1][2]) || x[0].name.localeCompare(y[0].name, 'fr')).map((x) => x[0]);
};

/** Annuaire : recherche par nom, filtres club et poste, tri, pagination. */
function directory({ q = '', team = null, pos = null, sort = 'goals', offset = 0, limit = 40, tops = false } = {}) {
  const nq = P.norm(q).slice(0, 40);
  const key = `dir|${nq}|${team || ''}|${pos || ''}|${sort}|${offset}|${limit}|${tops ? 1 : 0}`;
  return cached(key, (S) => {
    let list = [...S.players.values()].filter((p) => (team ? p.team_id === team && !p.gone : !p.gone || p.agg.apps > 0));
    if (pos && POS[pos]) list = list.filter((p) => p.pos === pos);
    if (nq) list = list.filter((p) => p.search.includes(nq) || nq.split(' ').every((w) => p.search.includes(w)));
    const sorted = order(list, SORTS[sort] ? sort : 'goals');
    const out = { total: sorted.length, offset, items: sorted.slice(offset, offset + limit).map(brief), threshold: S.threshold, rounds: S.rounds, counts: { players: [...S.players.values()].filter((p) => !p.gone).length, valued: [...S.players.values()].filter((p) => p.market_value).length } };
    if (tops) {
      const all0 = [...S.players.values()].filter((p) => !p.gone || p.agg.apps > 0);
      const top = (s, ok) => order(all0.filter(ok), s).slice(0, 3).map(brief);
      out.tops = { goals: top('goals', (p) => p.agg.goals > 0), assists: top('assists', (p) => p.agg.assists > 0), rating: top('rating', (p) => p.eligible && p.d.rating != null), value: top('value', (p) => p.market_value > 0) };
    }
    return out;
  });
}

const lineView = (p, l) => ({
  matchId: l.match_id, matchday: l.m.matchday, date: l.m.kickoff, live: l.m.status === 'live' ? 1 : undefined, home: l.home, oppId: l.home ? l.m.away_id : l.m.home_id,
  gf: l.gf, ga: l.ga, starter: l.starter, in: l.in_min, out: l.out_min, min: l.minutes, pos: l.fine || null,
  g: l.goals, pen: l.pens || undefined, a: l.assists, sh: l.shots, sot: l.sot, yc: l.yc, rc: l.rc, og: l.og || undefined, sv: l.saves, gc: l.conceded, fc: l.fouls_c, fs: l.fouls_s, r: l.rating,
});
const totals = (a, d) => ({
  sheets: a.sheets, apps: a.apps, starts: a.starts, subIn: a.subIn, minutes: a.minutes, goals: a.goals, pens: a.pens, assists: a.assists, shots: a.shots, sot: a.sot,
  foulsC: a.foulsC, foulsS: a.foulsS, offsides: a.offsides, yc: a.yc, rc: a.rc, og: a.og, saves: a.saves, conceded: a.conceded, cleanSheets: a.cs, n60: a.n60, ...d,
});

function scoutNotes(S, p, ranks) {
  const a = p.agg, d = p.d, plus = [], minus = [], watch = [];
  const R = Object.fromEntries(ranks.map((r) => [r.key, r]));
  const top = (k, min = 80) => R[k] && R[k].pct >= min;
  const low = (k, max = 15) => R[k] && R[k].pct <= max;
  const rk = (k) => `${nth(R[k].rank)} sur ${R[k].of} ${POS_PL[p.pos]}`;
  if (!a.apps) {
    watch.push(a.sheets ? `Convoqué ${plural(a.sheets, 'fois', 'fois')} sans entrer en jeu cette saison.` : 'Pas encore de temps de jeu en Ligue 1 cette saison.');
    if (p.status) watch.unshift(`${p.status.label}${p.status.reason ? ` : ${p.status.reason}` : ''}.`);
    return { plus, minus, watch };
  }
  // Points forts
  if (p.pos !== 'G' && a.goals >= 3 && a.sot >= a.goals && a.goals / a.sot >= 0.4) plus.push(`Finisseur efficace : 1 but tous les ${fr(a.sot / a.goals, 1)} tirs cadrés.`);
  if (top('g90') && a.goals >= 2) plus.push(`Menace constante : ${fr(d.g90, 2)} but par 90 min (${rk('g90')}).`);
  if (top('a90') && a.assists >= 2) plus.push(`Dernier passeur : ${plural(a.assists, 'passe décisive', 'passes décisives')} (${rk('a90')}).`);
  if (top('ga90') && p.pos === 'M' && a.goals + a.assists >= 3) plus.push(`Milieu décisif : impliqué sur ${a.goals + a.assists} buts (${a.goals} b, ${a.assists} pd).`);
  if (top('sh90') && a.shots >= 10) plus.push(`Gros volume de tirs : ${fr(d.sh90, 1)} par 90 min (${rk('sh90')}).`);
  if (top('fs90', 85) && a.foulsS >= 10) plus.push(`Provoque : ${fr(d.fs90, 1)} fautes subies par 90 min.`);
  if (p.pos === 'D' && a.goals + a.assists >= 3) plus.push(`Défenseur qui pèse devant : ${plural(a.goals, 'but')} et ${plural(a.assists, 'passe décisive', 'passes décisives')}.`);
  if ((p.pos === 'D' || p.pos === 'G') && top('cs', 75) && a.cs >= 3) plus.push(`Solide : ${a.cs} matchs sans encaisser sur ${a.n60} (${d.cs} %).`);
  if (p.pos === 'G' && d.svp != null && d.svp >= 72) plus.push(`Décisif sur sa ligne : ${d.svp} % des tirs cadrés arrêtés (${a.saves} arrêts).`);
  if (p.pos === 'G' && top('sv90') && a.saves >= 15) plus.push(`Très sollicité et présent : ${fr(d.sv90, 1)} arrêts par 90 min.`);
  if (top('rating') && d.rating != null) plus.push(`Régulier à haut niveau : note moyenne ${fr(d.rating, 2)} (${rk('rating')}).`);
  if (p.teamPlayed >= 5 && a.starts >= p.teamPlayed * 0.8) plus.push(`Indiscutable : ${a.starts} titularisations sur ${p.teamPlayed} matchs de son club.`);
  if (a.subGoals >= 2) plus.push(`Joker de luxe : ${a.subGoals} buts en sortant du banc.`);
  if ((p.pos === 'D' || p.pos === 'M') && a.yc + a.rc === 0 && a.minutes >= 600) plus.push(`Propre : aucun carton en ${a.minutes} minutes.`);
  // Points faibles
  if (a.yc >= 4 || (a.yc >= 3 && a.yc / a.apps >= 0.35)) minus.push(`Souvent averti : ${a.yc} cartons jaunes en ${a.apps} matchs.`);
  if (a.rc >= 1) minus.push(`${plural(a.rc, 'expulsion')} cette saison.`);
  if (p.pos === 'A' && a.shots >= 15 && a.goals / a.shots < 0.07) minus.push(`Manque d'efficacité : ${plural(a.goals, 'but')} pour ${a.shots} tirs.`);
  if (p.pos !== 'G' && a.shots >= 12 && a.sot / a.shots < 0.25) minus.push(`Peu précis : ${Math.round((a.sot / a.shots) * 100)} % de tirs cadrés.`);
  if (p.pos === 'A') {
    let dry = 0, mins = 0;
    for (let i = p.played.length - 1; i >= 0 && !p.played[i].goals; i--) { dry++; mins += p.played[i].minutes; }
    if (dry >= 5 && mins >= 270) minus.push(`Muet depuis ${dry} matchs (${mins} minutes).`);
  }
  if (low('fc90') && a.foulsC >= 12) minus.push(`Commet beaucoup de fautes : ${fr(d.fc90, 1)} par 90 min.`);
  if (a.offsides >= 8) minus.push(`Souvent pris au hors-jeu : ${a.offsides} fois.`);
  if (p.pos === 'G' && d.svp != null && d.svp < 60 && a.saves + a.conceded >= 15) minus.push(`Seulement ${d.svp} % des tirs cadrés arrêtés.`);
  if ((p.pos === 'D' || p.pos === 'G') && low('gc90') && a.n60 >= 4) minus.push(`Défense perméable quand il joue : ${fr(d.gc90, 2)} but encaissé par 90 min.`);
  if (low('rating') && d.rating != null) minus.push(`En difficulté : note moyenne ${fr(d.rating, 2)} (${rk('rating')}).`);
  if (a.og >= 1) minus.push(`${plural(a.og, 'but')} contre son camp.`);
  // À surveiller
  if (p.status) watch.push(`${p.status.label}${p.status.reason ? ` : ${p.status.reason}` : ''}${p.status.back ? ` (${p.status.back})` : ''}${p.status.est ? ' — estimation de l\'app' : ''}.`);
  const last5 = p.played.slice(-5).filter((l) => l.rating != null);
  if (last5.length >= 3 && d.rating != null && p.played.length > 5) {
    const f = last5.reduce((s, l) => s + l.rating, 0) / last5.length;
    if (f >= d.rating + 0.35) watch.push(`En forme : ${fr(f, 1)} de moyenne sur ses ${last5.length} derniers matchs (saison ${fr(d.rating, 1)}).`);
    else if (f <= d.rating - 0.35) watch.push(`En baisse : ${fr(f, 1)} de moyenne sur ses ${last5.length} derniers matchs (saison ${fr(d.rating, 1)}).`);
  }
  let streak = 0;
  for (let i = p.played.length - 1; i >= 0 && p.played[i].goals; i--) streak++;
  if (streak >= 2) watch.push(`Série en cours : buteur lors de ses ${streak} derniers matchs.`);
  const mine = p.lines.filter((l) => l.team_id === p.team_id && l.m.status === 'finished');
  if (mine.length >= 6) {
    const l3 = mine.slice(-3), before = mine.slice(0, -3);
    const s3 = l3.filter((l) => l.starter).length, sb = before.filter((l) => l.starter).length / before.length;
    if (s3 === 0 && sb >= 0.6) watch.push('A perdu sa place : pas titulaire lors des 3 derniers matchs.');
    if (s3 === 3 && sb <= 0.34) watch.push('S\'installe : titulaire lors des 3 derniers matchs.');
  }
  if (p.age != null && p.age <= 20 && p.eligible) watch.push(`Jeune qui joue : ${p.age} ans, déjà ${a.minutes} minutes.`);
  if (p.market_value && p.market_prev && p.market_value !== p.market_prev) watch.push(`Valeur marchande en ${p.market_value > p.market_prev ? 'hausse' : 'baisse'} : ${eur(p.market_prev)} → ${eur(p.market_value)}.`);
  if (!p.eligible) watch.push(`Échantillon réduit (${a.minutes} min) : les classements par poste commencent à ${S.threshold} min.`);
  return { plus: plus.slice(0, 5), minus: minus.slice(0, 4), watch: watch.slice(0, 5) };
}

function similar(S, p) {
  if (!p.eligible || p.gone) return [];
  const keys = BY_POS[p.pos] || [];
  const D = S.dist[p.pos] || {};
  const z = (x, k) => (x.d[k] == null || !D[k] ? null : (x.d[k] - D[k].mean) / D[k].sd);
  const out = [];
  for (const o of S.players.values()) {
    if (o.id === p.id || o.pos !== p.pos || !o.eligible || o.gone) continue;
    let s = 0, n = 0;
    for (const k of keys) { const a = z(p, k), b = z(o, k); if (a == null || b == null) continue; s += (a - b) ** 2; n++; }
    if (n >= 3) out.push([Math.sqrt(s / n), o]);
  }
  return out.sort((a, b) => a[0] - b[0]).slice(0, 3).map(([dist, o]) => ({ ...brief(o), r: o.d.rating, near: Math.max(0, Math.round(100 - dist * 35)) }));
}

/** Fiche « scout » d'un joueur. */
function sheet(id) {
  return cached(`sheet|${id}`, (S) => {
    const p = S.players.get(Number(id));
    if (!p) return null;
    const ranks = (BY_POS[p.pos] || []).map((k) => { const r = S.rankOf(p, k); return p.d[k] == null ? null : { key: k, label: METRICS[k].label, value: p.d[k], n: METRICS[k].n, unit: METRICS[k].pct ? '%' : undefined, low: METRICS[k].low ? 1 : undefined, ...(r || {}) }; }).filter(Boolean);
    const side = (h) => { const a = p.lines.filter((l) => !!l.home === h).reduce(add, zero()); return { ...totals(a, derive(a)) }; };
    let cum = 0;
    const log = p.lines.map((l) => lineView(p, l));
    const curve = p.played.map((l) => { cum += l.goals + l.assists; return { md: l.m.matchday, min: l.minutes, r: l.rating, cum }; });
    return {
      player: {
        id: p.id, name: p.name, teamId: p.team_id, pos: p.pos, posName: POS[p.pos], posLabel: p.posLabel, num: p.num, born: p.born, age: p.age, birthPlace: p.birth_place,
        height: p.height, weight: p.weight, nation: p.nation, nationCode: p.nation_code, gone: !!p.gone, regular: p.regular,
        value: p.market_value, valuePrev: p.market_prev, valueAt: p.market_value_at, valueSource: p.market_source, valueUrl: p.market_url,
        photo: p.photo,
      },
      status: p.status, threat: p.st.yellow && !p.st.yellow.suspended ? p.st.yellow.count : null,
      threshold: S.threshold, eligible: p.eligible, teamPlayed: p.teamPlayed, poolSize: (S.dist[p.pos] && S.dist[p.pos].rating ? S.dist[p.pos].rating.vals.length : 0), posPlural: POS_PL[p.pos],
      totals: totals(p.agg, p.d), ranks,
      form: p.played.slice(-5).map((l) => lineView(p, l)),
      curve, log: log.reverse(),
      split: { home: side(true), away: side(false) },
      scout: scoutNotes(S, p, ranks),
      similar: similar(S, p),
      values: all('SELECT date, value FROM player_values WHERE player_id = ? ORDER BY date', p.id),
    };
  });
}

const squadRow = (p) => ({ ...brief(p), posLabel: p.posLabel, regular: p.regular ? 1 : undefined, status: p.status || undefined, nation: p.nation, nationCode: p.nation_code, r: p.d.rating });
/** Effectif d'un club, par poste. */
function squad(teamId) {
  return cached(`squad|${teamId}`, (S) => {
    if (!S.teams.has(Number(teamId))) return null;
    const list = [...S.players.values()].filter((p) => p.team_id === Number(teamId) && !p.gone);
    const by = (pos) => list.filter((p) => p.pos === pos).sort((a, b) => (b.agg.minutes - a.agg.minutes) || a.name.localeCompare(b.name, 'fr')).map(squadRow);
    const val = list.reduce((s, p) => s + (p.market_value || 0), 0);
    const ages = list.filter((p) => p.age != null);
    return { teamId: Number(teamId), count: list.length, value: val || null, valued: list.filter((p) => p.market_value).length, avgAge: ages.length ? r1(ages.reduce((s, p) => s + p.age, 0) / ages.length) : null, G: by('G'), D: by('D'), M: by('M'), A: by('A') };
  });
}

/**
 * Palette tactique d'un club : son dernier onze de départ et son onze type, placés sur le terrain.
 * Le onze type part du système le plus utilisé cette saison, puis donne chaque poste au joueur encore au club qui l'a le plus souvent occupé.
 */
function board(teamId) {
  return cached(`board|${teamId}`, (S) => {
    const id = Number(teamId);
    if (!S.teams.has(id)) return null;
    const byMatch = new Map(); // match -> titulaires du club
    for (const p of S.players.values()) for (const l of p.lines) if (l.team_id === id && l.starter) { if (!byMatch.has(l.match_id)) byMatch.set(l.match_id, []); byMatch.get(l.match_id).push({ p, l }); }
    const games = (S.teamMatches.get(id) || []).filter((mid) => (byMatch.get(mid) || []).length >= 10)
      .map((mid) => { const xi = byMatch.get(mid); return { m: S.matches.get(mid), xi, lay: tactics.layout(xi.map(({ p, l }) => ({ p, fine: l.fine, pos: l.pos || p.pos, num: l.num || p.num }))) }; });
    if (!games.length) return { teamId: id, n: 0, formations: [], last: null, typical: null };
    const here = (p) => p.team_id === id && !p.gone;
    const short = (name) => { const w = String(name).trim().split(/\s+/); return w.length > 1 ? w[w.length - 1] : w[0]; };
    const token = (x, extra = {}) => ({
      id: x.p.id, name: short(x.p.name), full: x.p.name, num: x.num || x.p.num || null, ph: x.p.photo ? x.p.photo.small : undefined, x: x.x, y: x.y, role: x.fine || POS[x.pos] || null,
      left: here(x.p) ? undefined : 1, st: x.p.status && ['blesse', 'suspendu', 'autre', 'incertain'].includes(x.p.status.kind) ? x.p.status.kind : undefined, ...extra,
    });
    const g = games[games.length - 1], home = g.m.home_id === id;
    const last = { matchId: g.m.id, matchday: g.m.matchday, oppId: home ? g.m.away_id : g.m.home_id, home, gf: home ? g.m.home_score : g.m.away_score, ga: home ? g.m.away_score : g.m.home_score, formation: g.lay.formation, players: g.lay.players.map((x) => token(x)) };

    const count = new Map();
    for (const x of games) count.set(x.lay.formation, (count.get(x.lay.formation) || 0) + 1);
    const formations = [...count.entries()].map(([f, n]) => ({ f, n })).sort((a, b) => (b.n - a.n) || (games.map((x) => x.lay.formation).lastIndexOf(b.f) - games.map((x) => x.lay.formation).lastIndexOf(a.f)));
    const model = games.filter((x) => x.lay.formation === formations[0].f).pop(); // le match le plus récent joué dans le système préféré
    const starts = new Map(); // joueur -> { poste fin -> titularisations, '*' -> total }
    for (const x of games) for (const { p, l } of x.xi) { if (!starts.has(p.id)) starts.set(p.id, { p, n: {} }); const e = starts.get(p.id); e.n[l.fine || '?'] = (e.n[l.fine || '?'] || 0) + 1; e.n['*'] = (e.n['*'] || 0) + 1; }
    const pool = [...starts.values()].filter((e) => here(e.p));
    const taken = new Set();
    const slots = model.lay.players.map((x) => ({ x, best: Math.max(0, ...pool.map((e) => e.n[x.fine || '?'] || 0)) })).sort((a, b) => b.best - a.best);
    const chosen = new Map();
    for (const s of slots) {
      const free = pool.filter((e) => !taken.has(e.p.id));
      const pick = free.filter((e) => e.n[s.x.fine || '?']).sort((a, b) => (b.n[s.x.fine || '?'] - a.n[s.x.fine || '?']) || (b.n['*'] - a.n['*']))[0]
        || (here(s.x.p) && !taken.has(s.x.p.id) ? starts.get(s.x.p.id) : null)
        || free.filter((e) => e.p.pos === (s.x.pos || s.x.p.pos)).sort((a, b) => b.n['*'] - a.n['*'])[0];
      if (!pick) continue;
      taken.add(pick.p.id);
      chosen.set(s.x, pick);
    }
    const typicalPlayers = model.lay.players.filter((x) => chosen.has(x)).map((x) => { const e = chosen.get(x); return token({ ...x, p: e.p, num: e.p.num }, { starts: e.n['*'] }); });
    return { teamId: id, n: games.length, formations, last, typical: { formation: model.lay.formation, players: typicalPlayers, absent: typicalPlayers.filter((t) => t.st && t.st !== 'incertain').length } };
  });
}

/** « État de forme » d'un club : forme récente, blessés, suspendus, incertains, hors groupe, joueurs sous la menace. */
function teamStatus(teamId) {
  return cached(`status|${teamId}`, (S) => {
    const id = Number(teamId);
    if (!S.teams.has(id)) return null;
    const list = [...S.players.values()].filter((p) => p.team_id === id && !p.gone);
    const row = (p) => ({ id: p.id, name: p.name, pos: p.pos, num: p.num, regular: p.regular ? 1 : undefined, min: p.agg.minutes, ...p.status });
    const of = (kind) => list.filter((p) => p.status && p.status.kind === kind).sort((a, b) => (b.agg.minutes - a.agg.minutes)).map(row);
    const injured = [...of('blesse'), ...of('autre')], suspended = of('suspendu'), doubtful = of('incertain'), out = of('hors').filter((x) => x.min > 0 || x.n <= 3), threat = of('menace');
    // joueurs sous la menace qui ont déjà un autre statut (blessé et à deux jaunes, par exemple) : on les signale aussi
    for (const p of list) if (p.status && p.status.kind !== 'menace' && p.st.yellow && !p.st.yellow.suspended && p.status.kind === 'hors') threat.push({ id: p.id, name: p.name, pos: p.pos, num: p.num, regular: p.regular ? 1 : undefined, kind: 'menace', label: 'Sous la menace', reason: `${p.st.yellow.count} jaunes sur les 9 derniers matchs du club`, est: true });
    const absent = [...injured, ...suspended];
    const reg = absent.filter((x) => x.regular).length;
    const parts = [];
    parts.push(absent.length ? `${plural(absent.length, 'absent')}${reg ? ` dont ${plural(reg, 'titulaire habituel', 'titulaires habituels')}` : ''}` : 'Aucun absent connu');
    if (doubtful.length) parts.push(plural(doubtful.length, 'incertain'));
    if (out.length) parts.push(`${out.length} hors groupe au dernier match`);
    if (threat.length) parts.push(`${threat.length} sous la menace`);
    let form = [];
    try { const T = require('./stats').build().T.get(id); form = T ? T.games.slice(-5).map((g) => g.res) : []; } catch { form = []; }
    const sync = get('SELECT roster_at, absences_at FROM player_team_sync WHERE team_id = ?', id) || {};
    const sources = [...new Set(list.flatMap((p) => p.st.official.map((s) => s.source)))];
    const ids = S.teamMatches.get(id) || [];
    const lastM = ids.length ? S.matches.get(ids[ids.length - 1]) : null;
    return {
      teamId: id, form, summary: parts.join(' · '), injured, suspended, doubtful, out, threat,
      counts: { absent: absent.length, regulars: reg, doubtful: doubtful.length, out: out.length, threat: threat.length },
      official: sources.length > 0, sources, updatedAt: sync.absences_at || null,
      lastMatch: lastM ? { matchId: lastM.id, matchday: lastM.matchday, oppId: lastM.home_id === id ? lastM.away_id : lastM.home_id } : null,
      known: ids.length > 0 || sources.length > 0,
    };
  });
}

/** Joueurs d'une feuille de match, pour relier les compositions aux fiches. */
function matchPlayers(matchId) {
  return cached(`match|${matchId}`, (S) => {
    const out = [];
    for (const p of S.players.values()) for (const l of p.lines) if (l.match_id === Number(matchId)) out.push({ id: p.id, side: l.home ? 'h' : 'a', num: l.num || p.num || null, name: p.name, r: l.rating });
    return { players: out };
  });
}

/** Quelques lignes pour le coach IA : joueurs en forme et absents des deux équipes de chaque match de la journée. */
function coachLines(matchday) {
  try {
    const S = snapshot();
    if (!S.players.size) return '';
    const ms = all(`SELECT id, home_id, away_id FROM matches WHERE matchday = ? AND status IN ('scheduled','postponed','live') ORDER BY kickoff, id`, Number(matchday));
    if (!ms.length) return '';
    const of = (teamId) => {
      const list = [...S.players.values()].filter((p) => p.team_id === teamId && !p.gone);
      const hot = list.map((p) => { const l = p.played.slice(-3).filter((x) => x.rating != null); return l.length >= 2 ? [l.reduce((s, x) => s + x.rating, 0) / l.length, p, l] : null; }).filter(Boolean)
        .sort((a, b) => b[0] - a[0]).slice(0, 3).map(([r, p, l]) => `${p.name} (${POS[p.pos].toLowerCase()}, note ${fr(r, 1)} sur ${l.length} matchs, ${l.reduce((s, x) => s + x.goals, 0)} b ${l.reduce((s, x) => s + x.assists, 0)} pd ; saison ${p.agg.goals} b ${p.agg.assists} pd)`);
      const abs = list.filter((p) => p.status && ['blesse', 'suspendu', 'incertain', 'autre'].includes(p.status.kind))
        .sort((a, b) => b.agg.minutes - a.agg.minutes).slice(0, 8).map((p) => `${p.name} (${p.status.label.toLowerCase()}${p.status.reason ? `, ${p.status.reason}` : ''}${p.status.back ? `, ${p.status.back}` : ''}${p.regular ? ', titulaire habituel' : ''}${p.status.est ? ', estimation' : ''})`);
      const thr = list.filter((p) => p.status && p.status.kind === 'menace').map((p) => p.name);
      return `${S.teams.get(teamId).name} — en forme : ${hot.join(' ; ') || 'données insuffisantes'}. Absents : ${abs.join(' ; ') || 'aucun connu'}.${thr.length ? ` Sous la menace d'une suspension : ${thr.join(', ')}.` : ''}`;
    };
    const lines = ['', `## Joueurs — forme et absences (journée ${matchday})`,
      'Notes : estimation Cliquebet sur 10 à partir des faits de jeu. Absences : source externe quand elle est connectée, sinon estimations de l\'app (carton rouge, cumul de jaunes, absence de la dernière feuille de match) à présenter comme telles.'];
    for (const m of ms) { lines.push(of(m.home_id)); lines.push(of(m.away_id)); }
    return lines.join('\n');
  } catch (e) {
    console.warn('[joueurs] contexte coach', e.message);
    return '';
  }
}

// --- Synchronisation périodique ---------------------------------------------------------------------------------
async function refreshRoster(team) {
  const provider = require('./provider-espn');
  return applyRoster(team.id, P.rosterPlayers(await provider.fetchRoster(team.ext_id)));
}
async function refreshValues(team) {
  const provider = require('./provider-espn');
  const r = await tm.fetchSquad(team.ext_id, provider.currentSeasonYear(now()));
  return applyValues(team.id, r.players);
}
async function refreshAbsences(team) {
  return applyAbsences(team.id, await tm.fetchAbsences(team.ext_id));
}
const activeTeams = () => all(`SELECT t.id, t.ext_id, t.name, s.roster_at, s.values_at, s.absences_at FROM teams t LEFT JOIN player_team_sync s ON s.team_id = t.id
  WHERE t.id IN (SELECT home_id FROM matches UNION SELECT away_id FROM matches)`);
const older = (iso, ms) => !iso || Date.parse(iso) < now() - ms;
const stamp = (teamId, col) => run(`INSERT INTO player_team_sync(team_id, ${col}) VALUES(?, ?) ON CONFLICT(team_id) DO UPDATE SET ${col} = excluded.${col}`, teamId, isoNow());

/**
 * Appelée chaque minute par la synchronisation. Étale le travail : 2 effectifs au plus par minute (chaque club une fois par jour),
 * 3 feuilles de match en retard au plus, et, si MARKET_VALUES=transfermarkt, 1 page au plus par minute
 * (valeurs : une fois par semaine et par club ; absences : une fois par jour et par club). Une panne n'arrête rien.
 */
async function tick() {
  if (process.env.SYNC === 'off' || process.env.PLAYERS === 'off') return;
  const teams = activeTeams();
  for (const t of teams.filter((x) => older(x.roster_at, DAY)).slice(0, 2)) {
    try { await refreshRoster(t); } catch (e) { stamp(t.id, 'roster_at'); console.warn('[joueurs] effectif', t.name, e.message); }
  }
  if (get('SELECT 1 AS x FROM players LIMIT 1')) {
    try { await backfill({ limit: 3, delayMs: 300 }); } catch (e) { console.warn('[joueurs] rattrapage', e.message); }
  }
  try { await photos.tick(); } catch (e) { console.warn('[photos]', e.message); }
  if (tm.enabled()) {
    const a = teams.find((x) => tm.CLUBS[x.ext_id] && tm.CLUBS[x.ext_id].tm && older(x.absences_at, DAY));
    const v = a ? null : teams.find((x) => tm.CLUBS[x.ext_id] && tm.CLUBS[x.ext_id].tm && older(x.values_at, 7 * DAY));
    // en cas d'échec (page refusée, site indisponible) : on note la tentative et on attend le prochain créneau, sans insister
    if (a) { try { await refreshAbsences(a); } catch (e) { stamp(a.id, 'absences_at'); console.warn('[joueurs] absences', a.name, e.message); } }
    if (v) { try { await refreshValues(v); } catch (e) { stamp(v.id, 'values_at'); console.warn('[joueurs] valeurs', v.name, e.message); } }
  }
}

function overview() {
  const c = (sql) => get(sql).c;
  return {
    players: c('SELECT COUNT(*) AS c FROM players WHERE gone = 0'), gone: c('SELECT COUNT(*) AS c FROM players WHERE gone = 1'),
    lines: c('SELECT COUNT(*) AS c FROM player_matches'), matches: c('SELECT COUNT(*) AS c FROM player_sync WHERE n > 0'), pending: pendingMatches(1000).length,
    valued: c('SELECT COUNT(*) AS c FROM players WHERE market_value IS NOT NULL AND gone = 0'), statuses: c('SELECT COUNT(*) AS c FROM player_status'),
    provider: tm.enabled() ? tm.NAME : null, photos: photos.count(), photosOn: photos.ON,
    lastRoster: (get('SELECT MAX(roster_at) AS t FROM player_team_sync') || {}).t || null, lastValues: (get('SELECT MAX(values_at) AS t FROM player_team_sync') || {}).t || null,
  };
}

// --- Routes -----------------------------------------------------------------------------------------------------
/** Branche les routes (toutes derrière la connexion ; `admin` est le routeur réservé à l'administrateur). */
function mount(router, admin, h) {
  const int = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
  router.get('/l1/players', h((req) => directory({
    q: String(req.query.q || ''), team: int(req.query.team), pos: ['G', 'D', 'M', 'A'].includes(req.query.pos) ? req.query.pos : null,
    sort: String(req.query.sort || 'goals'), offset: Math.max(0, Math.min(5000, Number(req.query.offset) || 0)), limit: Math.max(1, Math.min(60, Number(req.query.limit) || 40)), tops: req.query.tops === '1',
  })));
  router.get('/l1/players/:id', h((req) => sheet(int(req.params.id)) || fail(404, 'Joueur introuvable.')));
  router.get('/l1/teams/:id/squad', h((req) => squad(int(req.params.id)) || fail(404, 'Équipe introuvable.')));
  router.get('/l1/teams/:id/board', h((req) => board(int(req.params.id)) || fail(404, 'Équipe introuvable.')));
  router.get('/l1/teams/:id/status', h((req) => teamStatus(int(req.params.id)) || fail(404, 'Équipe introuvable.')));
  router.get('/l1/photo-credits', h(() => ({ on: photos.ON, items: photos.credits() })));
  router.get('/l1/match/:id/players', h((req) => matchPlayers(int(req.params.id))));
  admin.get('/l1/overview', h(() => overview()));
  admin.put('/l1/players/:id/value', h((req) => { const b = req.body || {}; return setValue(int(req.params.id), b.value === '' ? null : b.value, { date: b.date || today(), source: String(b.source || MANUAL).slice(0, 40), url: /^https:\/\//.test(b.url || '') ? String(b.url).slice(0, 200) : null }); }));
  const said = (fn) => { try { return fn(); } catch (e) { if (e.status === 400 || e.status === 404) fail(e.status, e.message); throw e; } };
  admin.put('/l1/players/:id/photo', h((req) => said(() => photos.saveManual(int(req.params.id), (req.body || {}).photo, (req.body || {}).small, (req.body || {}).from))));
  const soon = async (fn) => { try { return await fn(); } catch (e) { if ([400, 404, 503].includes(e.status)) fail(e.status, e.message); throw e; } };
  admin.get('/l1/photos', h(() => photos.coverage()));
  admin.get('/l1/players/:id/photo/candidates', h((req) => soon(() => photos.candidates(int(req.params.id)))));
  admin.get('/l1/photo-relay', h(async (req, res) => { const x = await soon(() => photos.relay(req.query.file, req.query.large === '1')); res.set({ 'Content-Type': x.type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'", 'Cache-Control': 'private, max-age=3600' }).send(x.buf); }));
  admin.delete('/l1/players/:id/photo', h((req) => photos.remove(int(req.params.id))));
  admin.post('/l1/players/:id/photo/search', h(async (req) => { const p = get('SELECT team_id FROM players WHERE id = ?', int(req.params.id)); if (!p) fail(404, 'Joueur introuvable.'); photos.unblock(int(req.params.id)); const r = p.team_id ? await photos.refreshTeam(p.team_id) : { found: 0 }; return { found: r.found, photo: photos.map().get(int(req.params.id)) || null }; }));
  admin.put('/l1/players/:id/status', h((req) => setStatus(int(req.params.id), req.body || {})));
  admin.post('/l1/values/import', h((req) => { const b = req.body || {}; return importValues(Array.isArray(b.items) ? b.items : String(b.text || '').slice(0, 200000), { date: b.date || today(), source: String(b.source || MANUAL).slice(0, 40) }); }));
  admin.post('/l1/refresh', h(async (req) => {
    const what = String((req.body || {}).what || 'rosters');
    if (what === 'backfill') return backfill({ limit: 20, delayMs: 300 });
    if (what === 'photos') { photos.refreshAll({ max: 20 }).then((r) => { photos.count(); console.log(`[photos] recherche terminée : ${r.found} photo(s) sur ${r.checked} joueur(s)`); }).catch((e) => console.warn('[photos]', e.message)); return { started: true }; } // plusieurs minutes : on n'attend pas la fin
    if (what !== 'rosters') fail(400, 'Action inconnue.');
    const out = { clubs: 0, players: 0, errors: 0 };
    for (const t of activeTeams()) {
      try { const r = await refreshRoster(t); if (!r.skipped) { out.clubs++; out.players += r.n; } } catch { out.errors++; }
      await new Promise((r) => setTimeout(r, 300));
    }
    return out;
  }));
}

module.exports = {
  touch: bump,
  mount, tick, backfill, pendingMatches, applyRoster, recordMatch, applyValues, applyAbsences, importValues, setValue, setStatus,
  directory, sheet, squad, board, teamStatus, matchPlayers, coachLines, overview, snapshot, yellowWatch, refreshRoster, refreshValues, refreshAbsences, activeTeams,
  METRICS, BY_POS, MANUAL,
};
