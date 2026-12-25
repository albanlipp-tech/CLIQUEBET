'use strict';
// Joueurs de Ligue 1 : lecture des données du fournisseur (effectifs, résumés de match) et note Cliquebet.
// Fonctions pures, sans base ni réseau : testées dans test/players.test.js.

// Lettres que la décomposition Unicode ne ramène pas à une lettre simple (Højbjerg, Jørgensen, Łukasz…)
const LETTERS = { ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', đ: 'd', ð: 'd', ł: 'l', ı: 'i', þ: 'th' };
const norm = (s) => String(s || '').toLowerCase().replace(/[øæœßđðłıþ]/g, (c) => LETTERS[c]).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Pays (nom anglais du fournisseur) -> code ISO, pour afficher le nom en français et le drapeau.
const ISO = {
  france: 'FR', morocco: 'MA', algeria: 'DZ', tunisia: 'TN', senegal: 'SN', 'ivory coast': 'CI', "cote d'ivoire": 'CI', mali: 'ML', cameroon: 'CM', guinea: 'GN',
  'dr congo': 'CD', 'congo dr': 'CD', congo: 'CG', gabon: 'GA', ghana: 'GH', nigeria: 'NG', togo: 'TG', benin: 'BJ', 'burkina faso': 'BF', niger: 'NE',
  'cape verde': 'CV', 'cape verde islands': 'CV', angola: 'AO', 'guinea bissau': 'GW', gambia: 'GM', 'central african republic': 'CF', madagascar: 'MG', comoros: 'KM',
  mauritania: 'MR', egypt: 'EG', 'south africa': 'ZA', zambia: 'ZM', zimbabwe: 'ZW', haiti: 'HT', martinique: 'MQ', guadeloupe: 'GP', 'french guiana': 'GF',
  spain: 'ES', portugal: 'PT', italy: 'IT', germany: 'DE', belgium: 'BE', netherlands: 'NL', switzerland: 'CH', austria: 'AT', denmark: 'DK', sweden: 'SE',
  norway: 'NO', finland: 'FI', iceland: 'IS', poland: 'PL', 'czech republic': 'CZ', czechia: 'CZ', slovakia: 'SK', slovenia: 'SI', croatia: 'HR', serbia: 'RS',
  'bosnia and herzegovina': 'BA', 'bosnia herzegovina': 'BA', montenegro: 'ME', kosovo: 'XK', albania: 'AL', 'north macedonia': 'MK', greece: 'GR', turkey: 'TR', turkiye: 'TR',
  romania: 'RO', bulgaria: 'BG', hungary: 'HU', ukraine: 'UA', russia: 'RU', georgia: 'GE', armenia: 'AM', luxembourg: 'LU', ireland: 'IE', 'republic of ireland': 'IE',
  usa: 'US', 'united states': 'US', canada: 'CA', mexico: 'MX', brazil: 'BR', argentina: 'AR', uruguay: 'UY', colombia: 'CO', chile: 'CL', paraguay: 'PY',
  ecuador: 'EC', peru: 'PE', venezuela: 'VE', 'costa rica': 'CR', jamaica: 'JM', japan: 'JP', 'south korea': 'KR', 'korea republic': 'KR', australia: 'AU',
  israel: 'IL', iran: 'IR', uzbekistan: 'UZ', china: 'CN', 'new zealand': 'NZ', cyprus: 'CY', malta: 'MT', estonia: 'EE', latvia: 'LV', lithuania: 'LT', moldova: 'MD',
  indonesia: 'ID', jordan: 'JO', 'saudi arabia': 'SA', qatar: 'QA', 'united arab emirates': 'AE', iraq: 'IQ', syria: 'SY', lebanon: 'LB', suriname: 'SR', 'dominican republic': 'DO', panama: 'PA', honduras: 'HN', bolivia: 'BO', 'new caledonia': 'NC', reunion: 'RE', mayotte: 'YT', 'french polynesia': 'PF',
  'equatorial guinea': 'GQ', burundi: 'BI', rwanda: 'RW', kenya: 'KE', uganda: 'UG', tanzania: 'TZ', mozambique: 'MZ', libya: 'LY', sudan: 'SD', chad: 'TD', 'sierra leone': 'SL', liberia: 'LR',
};
// Les nations britanniques n'ont pas de code ISO de pays : nom français en dur
const UK = { england: 'Angleterre', scotland: 'Écosse', wales: 'Pays de Galles', 'northern ireland': 'Irlande du Nord' };
let frNames = null;
function nation(english) {
  const k = norm(english);
  if (!k) return { name: null, code: null };
  if (UK[k]) return { name: UK[k], code: null };
  const code = ISO[k] || null;
  if (!code) return { name: String(english).trim(), code: null };
  try { frNames = frNames || new Intl.DisplayNames(['fr'], { type: 'region' }); } catch { frNames = null; }
  let name = null;
  try { name = frNames && code !== 'XK' ? frNames.of(code) : null; } catch { name = null; }
  const FR = { CD: 'RD Congo', CG: 'Congo', XK: 'Kosovo', CI: 'Côte d\'Ivoire', CV: 'Cap-Vert' };
  return { name: FR[code] || name || String(english).trim(), code };
}

// Poste : G gardien, D défenseur, M milieu, A attaquant
function posOf(position) {
  const n = norm(position && (position.name || position.displayName));
  const a = String((position && position.abbreviation) || '').toUpperCase();
  if (/goalkeeper/.test(n) || a === 'G' || a === 'GK') return 'G';
  if (/defender|back/.test(n)) return 'D';
  if (/forward|striker|wing/.test(n)) return 'A';
  if (/midfield/.test(n)) return 'M';
  if (!a || a === 'SUB') return null;
  if (/^(CD|LB|RB|CB|SW|D)/.test(a) || /B$/.test(a.split('-')[0])) return 'D';
  if (/^(F|CF|ST|S|LF|RF|LW|RW)/.test(a)) return 'A';
  if (/M/.test(a)) return 'M';
  return null;
}
// Libellé fin du poste occupé pendant un match (quand le fournisseur le donne)
const FINE = {
  G: 'Gardien', CD: 'Défenseur central', 'CD-L': 'Défenseur central gauche', 'CD-R': 'Défenseur central droit', LB: 'Latéral gauche', RB: 'Latéral droit',
  LWB: 'Piston gauche', RWB: 'Piston droit', SW: 'Libéro', DM: 'Milieu défensif', 'DM-L': 'Milieu défensif', 'DM-R': 'Milieu défensif',
  CM: 'Milieu axial', 'CM-L': 'Milieu axial gauche', 'CM-R': 'Milieu axial droit', LM: 'Milieu gauche', RM: 'Milieu droit',
  AM: 'Milieu offensif', 'AM-L': 'Milieu offensif gauche', 'AM-R': 'Milieu offensif droit', LW: 'Ailier gauche', RW: 'Ailier droit',
  F: 'Avant-centre', CF: 'Avant-centre', 'CF-L': 'Attaquant axe gauche', 'CF-R': 'Attaquant axe droit', LF: 'Attaquant gauche', RF: 'Attaquant droit', ST: 'Avant-centre',
};
const fineOf = (abbr) => FINE[String(abbr || '').toUpperCase()] || null;

const int = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : null; };

// Effectif d'un club (réponse « roster » du fournisseur) -> joueurs normalisés. Tailles et poids convertis en cm et kg.
function rosterPlayers(json) {
  const out = [];
  for (const a of (json && json.athletes) || []) {
    if (!a || !a.id || !(a.displayName || a.fullName)) continue;
    const nat = nation(a.citizenship || (a.birthPlace && a.birthPlace.country));
    const inj = Array.isArray(a.injuries) && a.injuries.length ? a.injuries[0] : null;
    const st = a.status && a.status.type && a.status.type !== 'active' ? String(a.status.name || a.status.type) : null;
    out.push({
      ext: String(a.id),
      name: String(a.displayName || a.fullName).trim().slice(0, 80),
      short: a.shortName ? String(a.shortName).slice(0, 40) : null,
      pos: posOf(a.position) || 'M',
      num: a.jersey != null && a.jersey !== '' ? String(a.jersey).slice(0, 3) : null,
      born: a.dateOfBirth ? String(a.dateOfBirth).slice(0, 10) : null,
      birthPlace: a.birthPlace && a.birthPlace.city ? String(a.birthPlace.city).slice(0, 60) : null,
      height: a.height ? int(Number(a.height) * 2.54) : null, // pouces -> cm
      weight: a.weight ? int(Number(a.weight) * 0.45359237) : null, // livres -> kg
      nation: nat.name, nationCode: nat.code,
      status: st,
      photo: a.headshot && /^https:\/\/a\.espncdn\.com\/i\/headshots\/soccer\/players\/full\/\d+\.png$/.test(a.headshot.href || '') ? a.headshot.href : null,
      injury: inj ? String(inj.type && inj.type.description ? inj.type.description : inj.status || inj.shortComment || 'Blessé').slice(0, 80) : null,
    });
  }
  return out;
}

const minuteOf = (s) => { const m = /(\d+)/.exec(String(s || '')); return m ? Number(m[1]) : null; };
const stat = (p, name) => { const s = (p.stats || []).find((x) => x.name === name); return s ? Number(s.value) || 0 : 0; };

/**
 * Note Cliquebet d'un joueur sur un match, sur 10. Une estimation de l'app à partir des faits de jeu disponibles
 * (pas une note officielle, pas de données de passes ou de duels par joueur dans le flux).
 *   6,0 de base pour tout joueur entré en jeu
 *   +1,0 par but (+0,7 sur penalty) · +0,7 par passe décisive · +0,15 par tir cadré (max +0,6)
 *   +0,05 par faute subie (max +0,3) · −0,05 par faute commise (max −0,3)
 *   −0,3 carton jaune · −1,5 carton rouge · −1,0 but contre son camp
 *   résultat de l'équipe, à partir de 30 minutes jouées : +0,3 victoire, −0,3 défaite
 *   gardien : +0,25 par arrêt (max +1,5), +0,8 sans but encaissé (60 min et plus), −0,35 par but encaissé au-delà du premier
 *   défenseur : +0,5 sans but encaissé (60 min et plus), −0,2 par but encaissé au-delà du premier (max −0,8)
 *   milieu : +0,2 sans but encaissé (60 min et plus)
 *   moins de 20 minutes sans but ni passe : l'écart à 6,0 est divisé par deux
 *   bornée entre 3,0 et 10,0, arrondie au dixième
 */
function rate(l, pos) {
  if (!l || !l.minutes) return null;
  let d = 0;
  d += (l.goals - (l.pens || 0)) * 1.0 + (l.pens || 0) * 0.7 + l.assists * 0.7;
  d += Math.min(0.6, l.sot * 0.15);
  d += Math.min(0.3, l.foulsS * 0.05) - Math.min(0.3, l.foulsC * 0.05);
  d -= l.yc ? 0.3 : 0;
  d -= l.rc ? 1.5 : 0;
  d -= l.og * 1.0;
  if (l.minutes >= 30 && l.gf != null && l.ga != null) d += l.gf > l.ga ? 0.3 : l.gf < l.ga ? -0.3 : 0;
  const conceded = l.conceded != null ? l.conceded : l.ga || 0;
  const clean = l.minutes >= 60 && conceded === 0;
  if (pos === 'G') d += Math.min(1.5, l.saves * 0.25) + (clean ? 0.8 : 0) - Math.max(0, conceded - 1) * 0.35;
  else if (pos === 'D') d += (clean ? 0.5 : 0) - Math.min(0.8, Math.max(0, conceded - 1) * 0.2);
  else if (pos === 'M') d += clean ? 0.2 : 0;
  if (l.minutes < 20 && !l.goals && !l.assists) d /= 2;
  return Math.round(Math.max(3, Math.min(10, 6 + d)) * 10) / 10;
}

/**
 * Résumé de match du fournisseur -> une ligne par joueur de la feuille de match.
 * Renvoie { final, minute, score: {h, a}, home: extId, away: extId, lines: [...] } ; `lines` ne contient que les joueurs entrés en jeu
 * (plus les remplaçants restés sur le banc, avec minutes = 0, pour savoir qu'ils étaient convoqués).
 */
function linesFromSummary(d) {
  const comp = (d && d.header && d.header.competitions && d.header.competitions[0]) || {};
  const st = (comp.status && comp.status.type) || {};
  const final = !!st.completed || st.state === 'post';
  let maxClock = 0;
  for (const k of (d && d.keyEvents) || []) if (k.clock && Number(k.clock.value) > maxClock) maxClock = Number(k.clock.value);
  for (const c of (d && d.commentary) || []) { const v = c.play && c.play.clock ? Number(c.play.clock.value) : c.time ? Number(c.time.value) : 0; if (v > maxClock) maxClock = v; }
  const minute = final ? 90 : Math.max(1, Math.min(90, Math.ceil(maxClock / 60)));
  const score = {};
  for (const c of comp.competitors || []) score[c.homeAway === 'home' ? 'h' : 'a'] = c.score != null && c.score !== '' ? Number(c.score) : null;
  const out = { final, minute, score: { h: score.h != null ? score.h : null, a: score.a != null ? score.a : null }, home: null, away: null, lines: [] };
  for (const r of (d && d.rosters) || []) {
    const side = r.homeAway === 'home' ? 'h' : 'a';
    const teamExt = r.team && r.team.id != null ? String(r.team.id) : null;
    if (side === 'h') out.home = teamExt; else out.away = teamExt;
    for (const p of r.roster || []) {
      const a = p.athlete || {};
      if (!a.id) continue;
      const plays = p.plays || [];
      const subs = plays.filter((x) => x.substitution).map((x) => minuteOf(x.clock && x.clock.displayValue)).filter((x) => x != null);
      const red = plays.find((x) => x.redCard);
      const started = !!p.starter;
      const played = started || !!p.subbedIn || stat(p, 'appearances') > 0;
      let inMin = null, outMin = null, minutes = 0;
      if (played) {
        inMin = started ? null : (subs.length ? Math.min(90, subs[0]) : null);
        if (p.subbedOut) outMin = subs.length ? Math.min(90, subs[subs.length - 1]) : null;
        if (!started && p.subbedOut && subs.length < 2) outMin = null; // minute de sortie inconnue
        const redMin = red ? minuteOf(red.clock && red.clock.displayValue) : null;
        const from = started ? 0 : (inMin != null ? inMin : minute);
        const to = Math.min(redMin != null ? Math.min(90, redMin) : 90, outMin != null ? outMin : minute);
        minutes = Math.max(1, to - from);
      }
      const gf = side === 'h' ? out.score.h : out.score.a, ga = side === 'h' ? out.score.a : out.score.h;
      const line = {
        ext: String(a.id), name: String(a.displayName || a.fullName || '?').slice(0, 80), side, teamExt,
        num: p.jersey != null && p.jersey !== '' ? String(p.jersey).slice(0, 3) : null,
        pos: posOf(p.position), fine: fineOf(p.position && p.position.abbreviation),
        starter: started, inMin, outMin, minutes,
        goals: stat(p, 'totalGoals'), pens: plays.filter((x) => x.penaltyKick && x.didScore).length, assists: stat(p, 'goalAssists'),
        shots: stat(p, 'totalShots'), sot: stat(p, 'shotsOnTarget'), foulsC: stat(p, 'foulsCommitted'), foulsS: stat(p, 'foulsSuffered'),
        offsides: stat(p, 'offsides'), yc: stat(p, 'yellowCards') ? 1 : 0, rc: stat(p, 'redCards') ? 1 : 0, og: stat(p, 'ownGoals'),
        saves: stat(p, 'saves'), conceded: (p.stats || []).some((x) => x.name === 'goalsConceded') ? stat(p, 'goalsConceded') : null,
        gf, ga,
      };
      out.lines.push(line);
    }
  }
  return out;
}

module.exports = { norm, nation, posOf, fineOf, rosterPlayers, linesFromSummary, rate };
