'use strict';
// Fiche match (compos, remplacements, buts, cartons) et résumés vidéo.
const provider = require('./provider-espn');
const { get, all, run } = require('./db');
const { now } = require('./time');
const { normName } = require('./scoring');

const MIN = 60e3;

// Une seule requête au fournisseur par match à la fois, même si cinquante joueurs ouvrent la fiche ensemble
const flying = new Map();
function matchDetails(matchId) {
  if (flying.has(matchId)) return flying.get(matchId);
  const p = loadDetails(matchId).finally(() => flying.delete(matchId));
  flying.set(matchId, p);
  return p;
}
async function loadDetails(matchId) {
  const m = get('SELECT * FROM matches WHERE id = ?', matchId);
  if (!m) return null;
  const cached = get('SELECT * FROM match_details WHERE match_id = ?', matchId);
  const t = Date.now();
  const kickoffIn = Date.parse(m.kickoff) - now();
  // Durée du cache : 1 min en direct, 5 min dans les 2 h avant le match (compos), sinon 1 h ; définitif après le match
  const ttl = m.status === 'live' ? MIN : m.status === 'finished' ? 30 * MIN : kickoffIn < 2 * 60 * MIN ? 5 * MIN : 60 * MIN;
  const parse = (c) => { try { return JSON.parse(c.data); } catch { return null; } };
  const old = cached ? parse(cached) : null;
  // Fiche figée avant l'arrivée du momentum et des statistiques : on la recharge une fois
  const stale = cached && cached.final && old && !('momentum' in old) && t - cached.fetched_at > 60 * MIN;
  if (cached && !stale && (cached.final || t - cached.fetched_at < ttl)) return old;
  if (!m.ext_id || process.env.DETAILS === 'off') return cached ? parse(cached) : null;
  try {
    const d = await provider.fetchDetails(m.ext_id);
    const final = m.status === 'finished' && now() - Date.parse(m.kickoff) > 6 * 60 * MIN ? 1 : 0;
    run(`INSERT INTO match_details(match_id, fetched_at, final, data) VALUES(?,?,?,?)
         ON CONFLICT(match_id) DO UPDATE SET fetched_at = excluded.fetched_at, final = excluded.final, data = excluded.data`,
      matchId, t, final, JSON.stringify(d));
    if (d.venue && !m.venue) run('UPDATE matches SET venue = ? WHERE id = ?', d.venue, matchId);
    // Fiches joueurs : une ligne par joueur de la feuille de match, mise à jour à chaque rafraîchissement (direct compris)
    if (d.playerLines) { try { require('./players').recordMatch(m, d.playerLines); } catch (e) { console.warn('[joueurs] feuille de match', m.ext_id, e.message); } }
    return d;
  } catch (e) {
    console.warn('[détails]', m.ext_id, e.message);
    return cached ? parse(cached) : null;
  }
}

// --- Résumés vidéo -----------------------------------------------------
// Chaîne YouTube officielle de la Ligue 1 : on surveille son flux public et on associe
// ses vidéos aux matchs terminés. La vidéo se lit dans la fiche du match, sans quitter l'app.
const CHANNEL = process.env.HIGHLIGHTS_CHANNEL_ID || 'UCQsH5XtIc9hONE1BQjucM0g';
const ALIASES = {
  'Paris SG': ['psg', 'paris saint germain', 'paris sg'], 'Paris FC': ['paris fc', 'pfc', 'paris football club'], 'Marseille': ['marseille', 'om'],
  'Lyon': ['lyon', 'ol', 'olympique lyonnais'], 'Monaco': ['monaco', 'asm', 'as monaco'], 'Lille': ['lille', 'losc'], 'Lens': ['lens', 'rc lens', 'rcl'],
  'Rennes': ['rennes', 'stade rennais', 'srfc'], 'Nice': ['nice', 'ogc nice', 'ogcn'], 'Strasbourg': ['strasbourg', 'rcsa'],
  'Toulouse': ['toulouse', 'tfc'], 'Brest': ['brest', 'sb29', 'stade brestois'], 'Lorient': ['lorient', 'fcl'], 'Auxerre': ['auxerre', 'aja'],
  'Angers': ['angers', 'sco'], 'Le Havre': ['le havre', 'havre', 'hac'], 'Le Mans': ['le mans'], 'Troyes': ['troyes', 'estac'],
  'Nantes': ['nantes', 'fcn'], 'Metz': ['metz'], 'Saint-Étienne': ['saint etienne', 'asse'], 'Montpellier': ['montpellier', 'mhsc'], 'Reims': ['reims'],
};
const aliasesOf = (team) => ALIASES[team.name] || [normName(team.name), normName(team.abbr)];
const hasPhrase = (title, phrase) => new RegExp(`(^| )${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(title);

// Vrai si le titre est un résumé de ce match : les deux équipes citées, et soit le mot « résumé » ou « highlights »,
// soit le score final entre parenthèses, comme le fait la Ligue 1 : « OLYMPIQUE LYONNAIS - OLYMPIQUE DE MARSEILLE (1-2) | Week 14 ».
function isHighlightOf(title, home, away, m = null) {
  const t = normName(title);
  if (/(^| )(debrief|reactions?|conference|avant match|replay|full match)( |$)/.test(t) && !/(^| )resume( |$)/.test(t)) return false;
  const week = /(?:week|journee|matchday|j) ?(\d{1,2})(?: |$)/.exec(t);
  if (m && m.matchday && week && Number(week[1]) !== m.matchday) return false;
  const sc = /\((\d{1,2})\s*[-–]\s*(\d{1,2})\)/.exec(String(title));
  const byScore = !!(m && sc && m.home_score != null && Number(sc[1]) === m.home_score && Number(sc[2]) === m.away_score);
  if (!byScore && !/(^| )(resume|resumes|highlights|buts)( |$)/.test(t)) return false;
  const hit = (team) => aliasesOf(team).some((a) => hasPhrase(t, a));
  // "Paris FC" ne doit pas être confondu avec "Paris SG"
  return hit(home) && hit(away);
}

function parseFeed(xml) {
  const out = [];
  for (const entry of String(xml).split('<entry>').slice(1)) {
    const id = (entry.match(/<yt:videoId>([^<]+)/) || [])[1];
    const title = (entry.match(/<title>([^<]*)/) || [])[1];
    const published = (entry.match(/<published>([^<]+)/) || [])[1];
    if (id && title) out.push({ id, title: title.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"'), published });
  }
  return out;
}

const KNOWN = require('./highlights-known.json').videos.map(([id, title]) => ({ id, title }));
const FEEDS = [`playlist_id=UULF${CHANNEL.slice(2)}`, `channel_id=${CHANNEL}`]; // d'abord les vidéos sans les Shorts, sinon tout : chaque flux ne donne que les 15 dernières
const sides = (m) => [get('SELECT * FROM teams WHERE id = ?', m.home_id), get('SELECT * FROM teams WHERE id = ?', m.away_id)];
function attach(matches, videos) {
  let n = 0;
  for (const m of matches) {
    const [home, away] = sides(m);
    const v = videos.find((x) => (!x.published || Date.parse(x.published) > Date.parse(m.kickoff)) && isHighlightOf(x.title, home, away, m));
    if (v) { run('UPDATE matches SET highlights_url = ? WHERE id = ?', `https://www.youtube.com/watch?v=${v.id}`, m.id); n++; }
  }
  return n;
}
/** Les résumés déjà connus, pour les matchs trop anciens pour le flux */
function attachKnown() {
  return attach(all(`SELECT * FROM matches WHERE status = 'finished' AND highlights_url IS NULL AND kickoff > '2026-08-01' AND kickoff < '2026-12-20'`), KNOWN);
}
let lastScan = 0;
async function scanHighlights(force = false) {
  if (process.env.HIGHLIGHTS === 'off') return 0;
  const t = now();
  let found = attachKnown();
  // Matchs terminés depuis moins de 10 jours et encore sans résumé
  const pending = () => all(`SELECT * FROM matches WHERE status = 'finished' AND highlights_url IS NULL AND kickoff > ?`, new Date(t - 10 * 86400e3).toISOString());
  if (!pending().length) return found;
  if (!force && Date.now() - lastScan < 20 * MIN) return found;
  lastScan = Date.now();
  for (const q of FEEDS) {
    if (!pending().length) break;
    try {
      const res = await fetch(`https://www.youtube.com/feeds/videos.xml?${q}`, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`flux vidéo ${res.status}`);
      found += attach(pending(), parseFeed(await res.text()));
    } catch (e) { console.warn('[résumés]', e.message); }
  }
  return found;
}

module.exports = { attachKnown, KNOWN, matchDetails, scanHighlights, isHighlightOf, parseFeed };
