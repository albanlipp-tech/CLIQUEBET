'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'cliquebet.db');
if (DB_FILE !== ':memory:') fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 8000; PRAGMA cache_size = -65536; PRAGMA temp_store = MEMORY; PRAGMA mmap_size = 1073741824;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL,
  username_lc TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  emoji TEXT NOT NULL DEFAULT '⚽',
  prefs TEXT,                        -- préférences de notification (JSON), NULL = tout activé
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY,
  ext_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  abbr TEXT NOT NULL,
  color TEXT,
  alt_color TEXT
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY,
  ext_id TEXT UNIQUE,
  matchday INTEGER,
  kickoff TEXT NOT NULL,
  home_id INTEGER NOT NULL REFERENCES teams(id),
  away_id INTEGER NOT NULL REFERENCES teams(id),
  status TEXT NOT NULL DEFAULT 'scheduled',
  home_score INTEGER,
  away_score INTEGER,
  clock TEXT,
  odds_home REAL,
  odds_draw REAL,
  odds_away REAL,
  manual INTEGER NOT NULL DEFAULT 0,
  result_notified INTEGER NOT NULL DEFAULT 0,
  stats TEXT,
  goals TEXT,
  venue TEXT,
  broadcaster TEXT,
  highlights_url TEXT,
  highlights_manual INTEGER NOT NULL DEFAULT 0,
  scored_sig TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS widget_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS match_details (
  match_id INTEGER PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  fetched_at INTEGER NOT NULL,
  final INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
  ext_id TEXT PRIMARY KEY,
  season INTEGER NOT NULL,
  kickoff TEXT NOT NULL,
  home_ext TEXT NOT NULL,
  away_ext TEXT NOT NULL,
  home_name TEXT NOT NULL,
  away_name TEXT NOT NULL,
  home_score INTEGER NOT NULL,
  away_score INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS coach_usage (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS idx_matches_md ON matches(matchday);
CREATE INDEX IF NOT EXISTS idx_matches_kickoff ON matches(kickoff);
CREATE TABLE IF NOT EXISTS predictions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  home INTEGER NOT NULL,
  away INTEGER NOT NULL,
  bonus INTEGER NOT NULL DEFAULT 0,
  malus INTEGER NOT NULL DEFAULT 0,
  pts INTEGER,                       -- points acquis (NULL tant que le match n'est pas terminé)
  kind TEXT,                         -- upset | exact | diff | result | miss
  hit INTEGER NOT NULL DEFAULT 0,    -- 1 si le malus posé a fait mouche (score exact)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, match_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_pred_match ON predictions(match_id, user_id);
CREATE INDEX IF NOT EXISTS idx_pred_hit ON predictions(user_id, match_id) WHERE hit = 1;
CREATE INDEX IF NOT EXISTS idx_pred_hit_match ON predictions(match_id, user_id) WHERE hit = 1;
-- Répartition des pronos par score (tendance générale, révélée au coup d'envoi)
CREATE TABLE IF NOT EXISTS pred_counts (
  match_id INTEGER NOT NULL,
  home INTEGER NOT NULL,
  away INTEGER NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, home, away)
) WITHOUT ROWID;
-- Cliques privées : chaque joueur est aussi dans la compétition globale
CREATE TABLE IF NOT EXISTS leagues (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  prize TEXT NOT NULL DEFAULT '',
  pot_target INTEGER NOT NULL DEFAULT 70,   -- budget du lot en euros (0 = pas de cagnotte)
  pot_link TEXT NOT NULL DEFAULT '',        -- lien vers la cagnotte externe (l'app n'encaisse rien)
  forfeit TEXT NOT NULL DEFAULT '',         -- le gage du dernier
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS league_members (
  league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL,
  invited_by INTEGER,
  wish TEXT NOT NULL DEFAULT '',            -- lot choisi par le joueur s'il gagne
  paid INTEGER NOT NULL DEFAULT 0,          -- 0 = pas encore, 1 = déclaré par le joueur, 2 = confirmé par le créateur
  PRIMARY KEY (league_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_lm_user ON league_members(user_id);
-- Scores pré-calculés à chaque coup de sifflet final (classements instantanés, même à 500 000 joueurs)
CREATE TABLE IF NOT EXISTS user_scores (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pts INTEGER NOT NULL DEFAULT 0,
  season_pts INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  played INTEGER NOT NULL DEFAULT 0,
  upset INTEGER NOT NULL DEFAULT 0,
  exact INTEGER NOT NULL DEFAULT 0,
  diff INTEGER NOT NULL DEFAULT 0,
  result INTEGER NOT NULL DEFAULT 0,
  miss INTEGER NOT NULL DEFAULT 0,
  bonus_hits INTEGER NOT NULL DEFAULT 0,
  malus_hits INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_scores_total ON user_scores(total DESC, user_id);
CREATE TABLE IF NOT EXISTS user_md_scores (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  matchday INTEGER NOT NULL,
  pts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, matchday)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_md_pts ON user_md_scores(matchday, pts DESC, user_id);
-- Évolutions de score à annoncer (but, but refusé…)
CREATE TABLE IF NOT EXISTS score_events (
  id INTEGER PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  home_score INTEGER NOT NULL,
  away_score INTEGER NOT NULL,
  prev_home INTEGER,
  prev_away INTEGER,
  clock TEXT,
  created_at TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0
);
-- La Gazette : le journal de la journée d'une clique, rédigé par l'IA (une seule fois par clique et par journée)
CREATE TABLE IF NOT EXISTS gazettes (
  league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  matchday INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (league_id, matchday)
) WITHOUT ROWID;
-- Réactions des membres d'une clique sur un prono (après le coup d'envoi)
CREATE TABLE IF NOT EXISTS reactions (
  league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  PRIMARY KEY (league_id, match_id, target_id, user_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS recaps (
  matchday INTEGER PRIMARY KEY,
  sent_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS spies (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  matchday INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, target_id, matchday)
);
CREATE TABLE IF NOT EXISTS season_bets (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  url TEXT,
  created_at TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_spies_user ON spies(user_id);
CREATE INDEX IF NOT EXISTS idx_spies_target ON spies(target_id);
CREATE INDEX IF NOT EXISTS idx_react_target ON reactions(target_id);
CREATE INDEX IF NOT EXISTS idx_react_user ON reactions(user_id);
CREATE INDEX IF NOT EXISTS idx_leagues_owner ON leagues(owner_id);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subs(user_id);
CREATE TABLE IF NOT EXISTS reminders (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, match_id)
);
`);

// Coaching de mi-temps : une seule utilisation par joueur et par journée (garanti par la clé)
db.exec(`
CREATE TABLE IF NOT EXISTS ht_uses (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  matchday INTEGER NOT NULL,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, matchday)
) WITHOUT ROWID;
`);

// Colonnes ajoutées après coup (bases déjà créées)
for (const [table, col, def] of [['users', 'tv_delay', 'INTEGER NOT NULL DEFAULT 0'], ['users', 'fav_team', 'INTEGER'], ['users', 'fav_at', 'TEXT'], ['predictions', 'fan', 'INTEGER NOT NULL DEFAULT 0'], ['teams', 'logo_v', 'INTEGER'],
  ['users', 'photo', 'TEXT'], ['predictions', 'ht', 'INTEGER NOT NULL DEFAULT 0'], ['predictions', 'ht_home', 'INTEGER'], ['predictions', 'ht_away', 'INTEGER'], ['matches', 'ht_notified', 'INTEGER NOT NULL DEFAULT 0']]) {
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

const stmts = new Map();
const prep = (sql) => {
  let s = stmts.get(sql);
  if (!s) { s = db.prepare(sql); stmts.set(sql, s); }
  return s;
};
// Requêtes à liste variable : chaque tableau passé en paramètre remplace un "(??)" (dans l'ordre du SQL).
// Non mises en cache pour ne pas accumuler les variantes.
function allIn(sql, ...params) {
  const flat = [];
  const lists = params.filter(Array.isArray);
  if (lists.some((l) => !l.length)) return [];
  let i = 0;
  const text = sql.replace(/\(\?\?\)/g, () => `(${lists[i++].map(() => '?').join(',')})`);
  for (const p of params) { if (Array.isArray(p)) flat.push(...p); else flat.push(p); }
  return db.prepare(text).all(...flat);
}
const get = (sql, ...p) => prep(sql).get(...p);
const all = (sql, ...p) => prep(sql).all(...p);
const run = (sql, ...p) => prep(sql).run(...p);

let depth = 0;
function tx(fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

// --- Réglages de la plateforme (les règles sont les mêmes pour tous) -------
const DEFAULTS = {
  max_league_size: 50,      // joueurs par clique privée
  max_leagues_per_user: 10, // cliques par joueur
  fan_bonus: 2,             // bonus supporter : score exact sur le match de son club de cœur
  derby_stake: 2,           // derby de clochers : points pris à l'adversaire dont le club affronte le tien
  upset_odds: 4,            // cote à partir de laquelle un score exact vaut 5 pts
  daring_odds: 3.5,         // prime d'audace : bon résultat annoncé à cette cote ou plus = +1 (0 = désactivée)
  daring_odds2: 6,          // prime d'audace doublée (+2) à partir de cette cote (0 = pas de second palier)
  wild_goals: 5,            // score fou : score exact d'un match à ce nombre de buts ou plus = +1 (0 = désactivé)
  bonus_per_matchday: 2,    // bonus ×2 par journée
  malus_per_matchday: 1,    // malus par journée
  malus_penalty: 3,         // points retirés aux autres joueurs
  halftime_change: 1,       // coaching de mi-temps : changements de prono à la pause, par journée (0 = désactivé)
  spies_per_season: 2,      // espionnages par saison
  default_broadcaster: 'Ligue 1+', // diffuseur affiché par défaut (modifiable par match)
  coach_daily_limit: 15,    // questions par jour et par joueur au coach IA
  season_lock: null,        // date limite des paris de saison (ISO)
  season_points: { champion: 10, second: 6, third: 4, podium_misplaced: 2, relegated: 4, scorer: 8, assist: 8, flop: 6, surprise: 6 },
  top5_regulars: null,      // ids des équipes "habituées du top 5"
  season_results: null,     // { standings:[teamId], scorers:[nom], assists:[nom], closed_at }
  leaders: null,            // cache { scorers:[{name,team,value}], assists:[...] }
  last_sync: null,
  bot_user_id: null,        // « Le Coach » : l'algorithme joue comme un joueur fantôme
};

function getSetting(key) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return DEFAULTS[key] === undefined ? null : DEFAULTS[key];
  try { return JSON.parse(row.value); } catch { return row.value; }
}
function setSetting(key, value) {
  run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}
function getConfig() {
  const sp = { ...DEFAULTS.season_points, ...(getSetting('season_points') || {}) };
  return {
    maxLeagueSize: Number(getSetting('max_league_size')),
    maxLeaguesPerUser: Number(getSetting('max_leagues_per_user')),
    upsetOdds: Number(getSetting('upset_odds')),
    daringOdds: Number(getSetting('daring_odds')),
    daringOdds2: Number(getSetting('daring_odds2')),
    wildGoals: Number(getSetting('wild_goals')),
    fanBonus: Number(getSetting('fan_bonus')),
    derbyStake: Number(getSetting('derby_stake')),
    bonusPerMatchday: Number(getSetting('bonus_per_matchday')),
    malusPerMatchday: Number(getSetting('malus_per_matchday')),
    malusPenalty: Number(getSetting('malus_penalty')),
    halftimeChange: Number(getSetting('halftime_change')),
    spiesPerSeason: Number(getSetting('spies_per_season')),
    coachDailyLimit: Number(getSetting('coach_daily_limit')),
    defaultBroadcaster: getSetting('default_broadcaster') || '',
    seasonLock: getSetting('season_lock'),
    seasonPoints: sp,
  };
}

module.exports = { DB_FILE, db, get, all, allIn, run, tx, getSetting, setSetting, getConfig, DEFAULTS };
