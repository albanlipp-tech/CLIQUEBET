'use strict';
// Source de données : flux public ESPN (calendrier, scores en direct, cotes 1/N/2, buteurs/passeurs).
// Aucune clé API nécessaire. Si le flux change un jour, l'admin peut toujours saisir scores et cotes à la main.

const LEAGUE = process.env.LEAGUE || 'fra.1';
const BASE = `https://site.api.espn.com/apis/site/v2/sports/soccer/${LEAGUE}`;

// Noms et sigles "à la française"
const FR = {
  'Paris Saint-Germain': ['Paris SG', 'PSG'], 'Marseille': ['Marseille', 'OM'], 'Lyon': ['Lyon', 'OL'],
  'AS Monaco': ['Monaco', 'ASM'], 'Lille': ['Lille', 'LOSC'], 'Lens': ['Lens', 'RCL'],
  'Stade Rennais': ['Rennes', 'SRFC'], 'Nice': ['Nice', 'OGCN'], 'Strasbourg': ['Strasbourg', 'RCSA'],
  'Toulouse': ['Toulouse', 'TFC'], 'Brest': ['Brest', 'SB29'], 'Lorient': ['Lorient', 'FCL'],
  'AJ Auxerre': ['Auxerre', 'AJA'], 'Angers': ['Angers', 'SCO'], 'Le Havre AC': ['Le Havre', 'HAC'],
  'Paris FC': ['Paris FC', 'PFC'], 'Le Mans': ['Le Mans', 'LMFC'], 'Troyes': ['Troyes', 'ESTAC'],
  'Nantes': ['Nantes', 'FCN'], 'Metz': ['Metz', 'FCM'], 'Saint-Etienne': ['Saint-Étienne', 'ASSE'],
  'Montpellier': ['Montpellier', 'MHSC'], 'Stade de Reims': ['Reims', 'SDR'], 'Bordeaux': ['Bordeaux', 'FCGB'],
};

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'accept': 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; prono-app)' },
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`Flux indisponible (${res.status})`);
  return res.json();
}

// Cote américaine (+160 / -150) -> cote décimale européenne (2.60 / 1.67)
function americanToDecimal(v) {
  if (v == null) return null;
  if (typeof v === 'string') {
    if (/^even$/i.test(v.trim())) return 2;
    v = Number(v.replace('+', ''));
  }
  if (!Number.isFinite(v) || v === 0) return null;
  const d = v > 0 ? 1 + v / 100 : 1 + 100 / Math.abs(v);
  return Math.round(d * 100) / 100;
}

function parseOdds(comp) {
  const o = Array.isArray(comp.odds) ? comp.odds.find(Boolean) : null;
  if (!o) return null;
  const ml = o.moneyline || {};
  const pick = (side, legacy) => americanToDecimal(
    (ml[side] && ((ml[side].close && ml[side].close.odds) || (ml[side].open && ml[side].open.odds))) ??
    (legacy && legacy.moneyLine));
  const odds = { home: pick('home', o.homeTeamOdds), draw: pick('draw', o.drawOdds), away: pick('away', o.awayTeamOdds) };
  return odds.home && odds.draw && odds.away ? odds : null;
}

function parseTeam(c) {
  const t = c.team || {};
  const fr = FR[t.displayName];
  return {
    extId: String(t.id),
    name: fr ? fr[0] : (t.shortDisplayName || t.displayName || '?'),
    abbr: fr ? fr[1] : (t.abbreviation || '?'),
    color: t.color ? '#' + t.color : null,
    altColor: t.alternateColor ? '#' + t.alternateColor : null,
  };
}

// Écusson d'un club : la version pour fond sombre d'abord, sinon la version standard (200 px)
const logoUrls = (extId) => ['500-dark', '500'].map((v) => `https://a.espncdn.com/combiner/i?img=/i/teamlogos/soccer/${v}/${encodeURIComponent(extId)}.png&w=200&h=200`);

function parseStatus(st) {
  const type = (st && st.type) || {};
  const name = type.name || '';
  // Un match interrompu en cours de jeu reste « en direct » : seul un report avant le coup d'envoi rouvre les pronos
  if (/DELAYED/.test(name) && type.state === 'in') return { status: 'live', clock: 'Interrompu' };
  if (/POSTPONED|DELAYED/.test(name)) return { status: 'postponed' };
  if (/CANCEL|ABANDON/.test(name)) return { status: 'cancelled' };
  if (type.state === 'in') return { status: 'live', clock: /HALF_?TIME/.test(name) ? 'MT' : (st.displayClock || '') };
  if (type.state === 'post') return { status: type.completed ? 'finished' : 'postponed' };
  return { status: 'scheduled' };
}

function parseEvent(e) {
  const comp = e.competitions && e.competitions[0];
  if (!comp || !Array.isArray(comp.competitors)) return null;
  const h = comp.competitors.find((c) => c.homeAway === 'home');
  const a = comp.competitors.find((c) => c.homeAway === 'away');
  if (!h || !a) return null;
  const st = parseStatus(comp.status || e.status);
  const started = st.status === 'live' || st.status === 'finished';
  return {
    extId: String(e.id),
    seasonYear: e.season && e.season.year,
    kickoff: new Date(e.date).toISOString(),
    status: st.status,
    clock: st.clock || null,
    homeScore: started ? Number(h.score) : null,
    awayScore: started ? Number(a.score) : null,
    home: parseTeam(h),
    away: parseTeam(a),
    odds: parseOdds(comp),
    venue: comp.venue && comp.venue.fullName ? [comp.venue.fullName, comp.venue.address && comp.venue.address.city].filter(Boolean).join(', ') : null,
    stats: started ? parseStats(h, a) : null,
    goals: started ? parseGoals(comp, h) : null,
  };
}

// Stats de match (tirs, tirs cadrés, possession, corners) : base de l'xG estimé
function parseStats(h, a) {
  const one = (c) => {
    const m = {};
    for (const s of c.statistics || []) m[s.name] = Number(s.displayValue);
    if (!Number.isFinite(m.totalShots)) return null;
    return { shots: m.totalShots, sot: m.shotsOnTarget || 0, poss: m.possessionPct || null, corners: m.wonCorners || 0, fouls: m.foulsCommitted || 0 };
  };
  const hs = one(h), as = one(a);
  return hs && as ? { h: hs, a: as } : null;
}

// Buteurs (minute, joueur, penalty, c.s.c.)
function parseGoals(comp, h) {
  const homeId = String(h.team && h.team.id);
  return (comp.details || []).filter((d) => d.scoringPlay).map((d) => ({
    min: (d.clock && d.clock.displayValue) || '',
    side: String(d.team && d.team.id) === homeId ? 'h' : 'a',
    player: (d.athletesInvolved && d.athletesInvolved[0] && (d.athletesInvolved[0].shortName || d.athletesInvolved[0].displayName)) || '',
    pen: !!d.penaltyKick, og: !!d.ownGoal,
  }));
}

const parseEvents = (json) => (json.events || []).map(parseEvent).filter(Boolean);

// Saison en cours : commence en août de l'année N (ex. 2026 pour 2026-27)
function currentSeasonYear(nowMs) {
  if (process.env.SEASON_YEAR) return Number(process.env.SEASON_YEAR);
  const d = new Date(nowMs);
  return d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
}

async function fetchSeason(seasonYear) {
  const out = new Map();
  for (const y of [seasonYear, seasonYear + 1]) {
    const json = await fetchJson(`${BASE}/scoreboard?dates=${y}&limit=1000`);
    for (const ev of parseEvents(json)) if (ev.seasonYear === seasonYear) out.set(ev.extId, ev);
  }
  return [...out.values()];
}

// Le flux range les matchs par jour (heure de New York)
const feedDay = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso)).replace(/-/g, '');

async function fetchDay(yyyymmdd) {
  return parseEvents(await fetchJson(`${BASE}/scoreboard?dates=${yyyymmdd}`));
}

async function fetchLeaders() {
  const json = await fetchJson(`${BASE}/statistics`);
  const pick = (name) => {
    const s = (json.stats || []).find((x) => x.name === name);
    return ((s && s.leaders) || []).map((l) => ({
      name: l.athlete && l.athlete.displayName,
      team: l.athlete && l.athlete.team && (FR[l.athlete.team.displayName] ? FR[l.athlete.team.displayName][0] : l.athlete.team.displayName),
      value: l.value,
    })).filter((x) => x.name);
  };
  return { scorers: pick('goalsLeaders'), assists: pick('assistsLeaders') };
}

// Fiche détaillée d'un match : compositions, remplacements, buts, cartons, affluence
function eventKind(t) {
  const k = `${(t && t.type) || ''} ${(t && t.text) || ''}`.toLowerCase();
  if (/own/.test(k)) return 'og';
  if (/penalty/.test(k)) return /scored/.test(k) ? 'pen' : /miss|saved/.test(k) ? 'penmiss' : null;
  if (/goal/.test(k)) return 'goal';
  if (/red/.test(k)) return 'red';
  if (/yellow/.test(k)) return 'yellow';
  if (/substitution/.test(k)) return 'sub';
  if (/halftime/.test(k)) return 'ht';
  if (/end regular|full time|end of match/.test(k)) return 'ft';
  return null;
}
const lineOf = (abbr) => {
  const a = String(abbr || '').toUpperCase();
  if (a === 'G' || a === 'GK') return 'G';
  if (/^(SUB)$/.test(a)) return 'R';
  if (/F|ST|W$|^S/.test(a) && !/B/.test(a)) return 'A';
  if (/M/.test(a)) return 'M';
  if (/D|B/.test(a)) return 'D';
  return 'M';
};

// Momentum : pour chaque tranche de 3 minutes, qui pousse et à quel point.
// Chaque action offensive pèse (but ou tir cadré 2, tir 1, corner 0,5, hors-jeu 0,4) et son effet s'estompe sur les minutes suivantes.
// Valeur positive : l'équipe à domicile domine ; négative : l'équipe à l'extérieur. Échelle -100 à 100.
function momentumOf(acts) {
  if (!acts.length) return null;
  const STEP = 3, last = Math.max(...acts.map((a) => a.t));
  const n = Math.min(40, Math.max(1, Math.ceil((last + 0.01) / STEP)));
  const raw = [];
  for (let i = 0; i < n; i++) {
    const at = (i + 1) * STEP;
    let h = 0, a = 0;
    for (const x of acts) {
      const age = at - x.t;
      if (age < 0 || age > 12) continue;
      const w = x.w * Math.exp(-age / 5);
      if (x.side === 'h') h += w; else a += w;
    }
    raw.push(h - a);
  }
  const max = Math.max(1.5, ...raw.map(Math.abs));
  return { step: STEP, values: raw.map((v) => Math.round((v / max) * 100)) };
}
const stat = (p, name) => { const s = (p.stats || []).find((x) => x.name === name); return s ? Number(s.value) || 0 : 0; };
function parseDetails(d) {
  const homeRoster = (d.rosters || []).find((r) => r.homeAway === 'home');
  const homeExt = homeRoster && homeRoster.team ? String(homeRoster.team.id) : null;
  const lineups = {};
  for (const r of d.rosters || []) {
    const players = (r.roster || []).map((p) => ({
      name: (p.athlete && (p.athlete.displayName || p.athlete.fullName)) || '?',
      num: p.jersey || '',
      line: lineOf(p.position && p.position.abbreviation),
      starter: !!p.starter,
      in: !!p.subbedIn,
      out: !!p.subbedOut,
      place: Number(p.formationPlace) || 99,
      g: stat(p, 'totalGoals'), yc: stat(p, 'yellowCards'), rc: stat(p, 'redCards'), sh: stat(p, 'totalShots'),
      min: ((p.plays || []).find((x) => x.substitution) || {}).clock ? ((p.plays || []).find((x) => x.substitution).clock.displayValue || '') : '',
    }));
    lineups[r.homeAway === 'home' ? 'h' : 'a'] = {
      formation: r.formation || null,
      starters: players.filter((p) => p.starter).sort((a, b) => a.place - b.place),
      bench: players.filter((p) => !p.starter),
    };
  }
  const stamp = (w) => { const x = Date.parse(w || ''); return Number.isFinite(x) ? x : null; };
  // « Goal! Lyon 1, Marseille 2. » : le score après le but, domicile d'abord
  const scoreIn = (txt) => { const x = /^Goal!\s.+?\s(\d+),\s.+?\s(\d+)\./.exec(String(txt || '')); return x ? [Number(x[1]), Number(x[2])] : undefined; };
  const events = [];
  for (const k of d.keyEvents || []) {
    const kind = eventKind(k.type);
    if (!kind) continue;
    const names = (k.participants || []).map((p) => p.athlete && p.athlete.displayName).filter(Boolean);
    events.push({
      kind,
      min: (k.clock && k.clock.displayValue) || '',
      side: k.team && homeExt ? (String(k.team.id) === homeExt ? 'h' : 'a') : null,
      player: names[0] || '',
      other: names[1] || '', // passeur (but) ou joueur sorti (remplacement)
      ts: stamp(k.wallclock), // heure réelle de l'action : sert à la synchro télé
      score: scoreIn(k.text),
    });
  }
  // Statistiques en direct des deux équipes
  const STAT = { possessionPct: 'poss', totalShots: 'shots', shotsOnTarget: 'sot', wonCorners: 'corners', foulsCommitted: 'fouls', offsides: 'offsides', saves: 'saves', yellowCards: 'yellow', redCards: 'red', blockedShots: 'blocked', totalPasses: 'passes', accuratePasses: 'passesOk', totalTackles: 'tackles', interceptions: 'interceptions' };
  let stats = null;
  for (const t of (d.boxscore && d.boxscore.teams) || []) {
    const o = {};
    for (const s of t.statistics || []) { const k = STAT[s.name]; const v = Number(s.displayValue); if (k && Number.isFinite(v)) o[k] = v; }
    if (o.passes) o.passPct = Math.round((100 * (o.passesOk || 0)) / o.passes);
    if (Object.keys(o).length) { stats = stats || {}; stats[t.homeAway === 'home' ? 'h' : 'a'] = o; }
  }
  if (stats && !(stats.h && stats.a)) stats = null;
  // Le fil du match, minute par minute, réécrit en français à partir du type de chaque action
  const homeName = homeRoster && homeRoster.team ? homeRoster.team.displayName : null;
  const sideOf = (team) => {
    if (!team) return null;
    if (team.id != null && homeExt) return String(team.id) === homeExt ? 'h' : 'a';
    return team.displayName && homeName ? (team.displayName === homeName ? 'h' : 'a') : null;
  };
  const feed = [];
  const acts = []; // actions offensives datées, pour le momentum
  const seen = new Set();
  let added1 = null, added2 = null;
  for (const c of d.commentary || []) {
    const min = (c.time && c.time.displayValue) || '';
    const p = c.play;
    if (!p) {
      const m = /announced (\d+) minutes? of added time/i.exec(c.text || '');
      if (m) { const half2 = parseInt(min, 10) >= 80; if (half2) added2 = Number(m[1]); else added1 = Number(m[1]); feed.push({ min, kind: 'info', side: null, text: `${m[1]} min de temps additionnel` }); }
      continue;
    }
    if (p.id && seen.has(p.id)) continue; // une action = une ligne (le flux en donne parfois deux)
    if (p.id) seen.add(p.id);
    const type = (p.type && p.type.type) || '';
    const n = (p.participants || []).map((x) => x.athlete && x.athlete.displayName).filter(Boolean);
    const side = sideOf(p.team);
    const team = p.team && p.team.displayName;
    const sec = p.clock && Number(p.clock.value);
    const press = (w) => { if (Number.isFinite(sec) && side) acts.push({ t: sec / 60, side, w }); };
    let kind = 'play', text = null;
    if (type === 'goal') { kind = 'goal'; text = `BUT ! ${n[0] || team || ''}${n[1] ? `, sur une passe de ${n[1]}` : ''}`; press(2); }
    else if (/^own-goal/.test(type)) { kind = 'goal'; text = `But contre son camp${n[0] ? ` de ${n[0]}` : ''}`; }
    else if (/^penalty---scored/.test(type)) { kind = 'goal'; text = `Penalty transformé${n[0] ? ` par ${n[0]}` : ''}`; press(2); }
    else if (/^penalty---(missed|saved)/.test(type)) { kind = 'big'; text = `Penalty manqué${n[0] ? ` par ${n[0]}` : ''}`; press(2); }
    else if (type === 'shot-on-target') { text = `Tir cadré${n[0] ? ` de ${n[0]}` : ''}, le gardien s'interpose`; press(2); }
    else if (type === 'shot-off-target') { text = `Tir${n[0] ? ` de ${n[0]}` : ''}, à côté`; press(1); }
    else if (type === 'shot-blocked') { text = `Tir${n[0] ? ` de ${n[0]}` : ''} contré`; press(1); }
    else if (type === 'shot-hit-woodwork') { kind = 'big'; text = `${n[0] || 'Le tir'} trouve le montant !`; press(2); }
    else if (type === 'corner-awarded') { text = `Corner${team ? ` pour ${team}` : ''}`; press(0.5); }
    else if (type === 'offside') { text = `Hors-jeu${team ? ` sifflé contre ${team}` : ''}`; press(0.4); }
    else if (type === 'foul') { if (!/^Foul by/i.test(c.text || '')) continue; text = `Faute${n[0] ? ` de ${n[0]}` : ''}`; }
    else if (type === 'handball') text = `Main${n[0] ? ` de ${n[0]}` : ''}`;
    else if (type === 'yellow-card') { kind = 'yellow'; text = `Carton jaune${n[0] ? ` pour ${n[0]}` : ''}`; }
    else if (/red-card/.test(type)) { kind = 'red'; text = `Carton rouge${n[0] ? ` pour ${n[0]}` : ''}`; }
    else if (type === 'substitution') { kind = 'sub'; text = `Changement : ${n[0] || '?'} entre${n[1] ? `, ${n[1]} sort` : ''}`; }
    else if (/var/.test(type)) { kind = 'big'; text = 'La VAR intervient'; }
    else if (type === 'kickoff') { kind = 'info'; text = 'Coup d\'envoi'; }
    else if (type === 'halftime') { kind = 'info'; text = 'Mi-temps'; }
    else if (type === 'start-2nd-half') { kind = 'info'; text = 'Reprise : la seconde période commence'; }
    else if (type === 'start-delay') { kind = 'info'; text = 'Le jeu est interrompu'; }
    else if (type === 'end-delay') { kind = 'info'; text = 'Le jeu reprend'; }
    else if (/^end-/.test(type)) { kind = 'info'; text = 'Fin du match'; }
    if (!text) continue;
    const prev = feed[feed.length - 1];
    if (prev && prev.text === text && prev.min === min) continue;
    feed.push({ min, kind, side, text, ts: stamp(p.wallclock) });
  }
  const types = new Set((d.keyEvents || []).map((k) => k.type && k.type.type));
  const isEnd = (x) => /^end-(?!delay)/.test(x || ''); // « end-delay » n'est que la fin d'une interruption
  const when = (test) => { const k = (d.keyEvents || []).find((e) => test(e.type && e.type.type)); return k ? stamp(k.wallclock) : null; };
  const periods = { k1: when((x) => x === 'kickoff'), ht: when((x) => x === 'halftime'), k2: when((x) => x === 'start-2nd-half'), ft: when(isEnd) };
  const phase = [...types].some(isEnd) ? 'ft' : types.has('start-2nd-half') ? 'h2' : types.has('halftime') ? 'ht' : types.has('kickoff') ? 'h1' : null;
  // Score à la pause
  let ht = null;
  const comp = d.header && d.header.competitions && d.header.competitions[0];
  if (comp && phase && phase !== 'h1') {
    const ls = (ha) => { const c = (comp.competitors || []).find((x) => x.homeAway === ha); const v = c && c.linescores && c.linescores[0] && Number(c.linescores[0].displayValue); return Number.isFinite(v) ? v : null; };
    const hh = ls('home'), aa = ls('away');
    if (hh != null && aa != null) ht = { h: hh, a: aa };
  }
  const gi = d.gameInfo || {};
  const ref = (gi.officials || []).map((o) => o.fullName || o.displayName).filter(Boolean)[0] || null;
  return {
    venue: gi.venue && gi.venue.fullName ? [gi.venue.fullName, gi.venue.address && gi.venue.address.city].filter(Boolean).join(', ') : null,
    attendance: gi.attendance || null,
    referee: ref,
    lineups: lineups.h && lineups.a && lineups.h.starters.length ? lineups : null,
    events,
    stats, feed: feed.slice(-120), momentum: momentumOf(acts),
    phase, ht, added: { first: added1, second: added2 }, periods,
  };
}

// Joueurs : résumé brut d'un match et effectif d'un club (lus par server/players.js)
const fetchSummary = (extId) => fetchJson(`${BASE}/summary?event=${encodeURIComponent(extId)}`);
const fetchRoster = (teamExtId) => fetchJson(`${BASE}/teams/${encodeURIComponent(teamExtId)}/roster`);
const fetchDetails = async (extId) => {
  const raw = await fetchSummary(extId);
  const d = parseDetails(raw);
  // Lignes par joueur de la feuille de match : jointes sans être stockées avec le détail (propriété non énumérable)
  try { Object.defineProperty(d, 'playerLines', { value: require('./players-parse').linesFromSummary(raw), enumerable: false }); } catch { /* le détail du match prime */ }
  return d;
};

module.exports = { fetchSummary, fetchRoster, logoUrls, fetchDetails, parseDetails, fetchSeason, fetchDay, fetchLeaders, feedDay, parseEvents, parseEvent, americanToDecimal, currentSeasonYear };
