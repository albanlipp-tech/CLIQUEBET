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
  if (cached && (cached.final || t - cached.fetched_at < ttl)) return parse(cached);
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
// les vidéos "Résumé" aux matchs terminés. En secours : un lien de recherche prêt à l'emploi.
const CHANNEL = process.env.HIGHLIGHTS_CHANNEL_ID || 'UCQsH5XtIc9hONE1BQjucM0g';
const ALIASES = {
  'Paris SG': ['psg', 'paris saint germain', 'paris sg'], 'Paris FC': ['paris fc', 'pfc'], 'Marseille': ['marseille', 'om'],
  'Lyon': ['lyon', 'ol'], 'Monaco': ['monaco', 'asm', 'as monaco'], 'Lille': ['lille', 'losc'], 'Lens': ['lens', 'rc lens', 'rcl'],
  'Rennes': ['rennes', 'stade rennais', 'srfc'], 'Nice': ['nice', 'ogc nice', 'ogcn'], 'Strasbourg': ['strasbourg', 'rcsa'],
  'Toulouse': ['toulouse', 'tfc'], 'Brest': ['brest', 'sb29'], 'Lorient': ['lorient', 'fcl'], 'Auxerre': ['auxerre', 'aja'],
  'Angers': ['angers', 'sco'], 'Le Havre': ['le havre', 'havre', 'hac'], 'Le Mans': ['le mans'], 'Troyes': ['troyes', 'estac'],
  'Nantes': ['nantes', 'fcn'], 'Metz': ['metz'], 'Saint-Étienne': ['saint etienne', 'asse'], 'Montpellier': ['montpellier', 'mhsc'], 'Reims': ['reims'],
};
const aliasesOf = (team) => ALIASES[team.name] || [normName(team.name), normName(team.abbr)];
const hasPhrase = (title, phrase) => new RegExp(`(^| )${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(title);

// Vrai si le titre est un résumé de ce match (les deux équipes citées + "résumé"/"highlights")
function isHighlightOf(title, home, away) {
  const t = normName(title);
  if (!/(^| )(resume|resumes|highlights|buts)( |$)/.test(t)) return false;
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

let lastScan = 0;
async function scanHighlights(force = false) {
  if (process.env.HIGHLIGHTS === 'off') return 0;
  const t = now();
  // Matchs terminés depuis moins de 4 jours et encore sans résumé
  const pending = all(
    `SELECT * FROM matches WHERE status = 'finished' AND highlights_url IS NULL AND kickoff > ?`,
    new Date(t - 4 * 86400e3).toISOString());
  if (!pending.length) return 0;
  if (!force && Date.now() - lastScan < 20 * MIN) return 0;
  lastScan = Date.now();
  let found = 0;
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`flux vidéo ${res.status}`);
    const videos = parseFeed(await res.text());
    for (const m of pending) {
      const home = get('SELECT * FROM teams WHERE id = ?', m.home_id), away = get('SELECT * FROM teams WHERE id = ?', m.away_id);
      const v = videos.find((x) => (!x.published || Date.parse(x.published) > Date.parse(m.kickoff)) && isHighlightOf(x.title, home, away));
      if (v) { run('UPDATE matches SET highlights_url = ? WHERE id = ?', `https://www.youtube.com/watch?v=${v.id}`, m.id); found++; }
    }
  } catch (e) {
    console.warn('[résumés]', e.message);
  }
  return found;
}

module.exports = { matchDetails, scanHighlights, isHighlightOf, parseFeed };
