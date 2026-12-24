'use strict';
/*
 * Fournisseur OPTIONNEL : valeurs marchandes et indisponibilités (blessés, suspendus) lues sur Transfermarkt.
 *
 * ⚠️ DÉSACTIVÉ PAR DÉFAUT. Les conditions d'utilisation de Transfermarkt n'autorisent pas la collecte automatisée
 * de ses pages. Ce module ne tourne que si l'exploitant de l'app le décide en posant MARKET_VALUES=transfermarkt,
 * sous sa responsabilité (idéalement avec l'accord de Transfermarkt ou une licence de données). Sans cette variable,
 * l'app n'appelle jamais ce site : les valeurs et les absences se saisissent alors à la main dans l'admin
 * (saisie unitaire ou import « nom;club;valeur »).
 *
 * Garde-fous quand il est activé :
 *  - cadence prudente : une page à la fois, 2 s de pause, valeurs une fois par semaine au plus, absences une fois par jour au plus ;
 *  - aucune donnée de l'app ni de ses utilisateurs dans les requêtes (agent utilisateur générique, pas de cookie) ;
 *  - la page est vérifiée (le titre doit porter le nom du club attendu) avant d'être lue ;
 *  - une valeur n'est attribuée qu'à un joueur rapproché sans ambiguïté (nom, puis date de naissance ou numéro) : sinon rien ;
 *  - la source, le lien vers la page du joueur et la date de relevé sont toujours conservés et affichés.
 */
const { norm } = require('./players-parse');

const SITE = 'https://www.transfermarkt.fr';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36';
const enabled = () => String(process.env.MARKET_VALUES || '').toLowerCase() === 'transfermarkt';

// Club (identifiant du flux des matchs) -> identifiant Transfermarkt + mot attendu dans le titre de la page (contrôle).
const CLUBS = {
  176: { tm: 244, expect: 'marseille' }, 160: { tm: 583, expect: 'paris saint germain' }, 167: { tm: 1041, expect: 'lyon' },
  175: { tm: 826, expect: 'lens' }, 166: { tm: 1082, expect: 'lille' }, 174: { tm: 162, expect: 'monaco' },
  2502: { tm: 417, expect: 'nice' }, 169: { tm: 273, expect: 'rennais' }, 6997: { tm: 3911, expect: 'brest' },
  273: { tm: 1158, expect: 'lorient' }, 180: { tm: 667, expect: 'strasbourg' }, 179: { tm: 415, expect: 'toulouse' },
  172: { tm: 290, expect: 'auxerre' }, 7868: { tm: 1420, expect: 'angers' }, 3236: { tm: 738, expect: 'havre' },
  6851: { tm: 10004, expect: 'paris fc' }, 2697: { tm: null, expect: 'le mans' } /* identifiant non vérifié : club ignoré tant qu'il n'est pas renseigné */, 170: { tm: 1095, expect: 'troyes' },
};
const squadUrl = (tm, season) => `${SITE}/club/kader/verein/${tm}/saison_id/${season}/plus/1`;
const absencesUrl = (tm) => `${SITE}/club/sperrenundverletzungen/verein/${tm}`;

const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', eacute: 'é', egrave: 'è', ccedil: 'ç', agrave: 'à', ecirc: 'ê', ocirc: 'ô', icirc: 'î', iuml: 'ï', euml: 'ë', uuml: 'ü', ouml: 'ö', auml: 'ä' };
const decode = (s) => String(s || '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => (ENT[n.toLowerCase()] != null ? ENT[n.toLowerCase()] : m));
const text = (html) => decode(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// « 4,00 mio. € » -> 4000000 · « 200 k. € » -> 200000 · « - » -> null
function parseValue(s) {
  const m = /([\d.,]+)\s*(mrd|mio|md|m|k)?\.?\s*€/i.exec(String(s || '').replace(/\u00a0/g, ' '));
  if (!m) return null;
  const n = Number(m[1].replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = (m[2] || '').toLowerCase();
  const mult = u === 'mrd' || u === 'md' ? 1e9 : u === 'mio' || u === 'm' ? 1e6 : u === 'k' ? 1e3 : 1;
  return Math.round(n * mult);
}

const MONTHS = { janv: 1, jan: 1, fevr: 2, fev: 2, mars: 3, avr: 4, mai: 5, juin: 6, juil: 7, aout: 8, sept: 9, sep: 9, oct: 10, nov: 11, dec: 12 };
// « 1 avr. 1998 » / « 25 sept. 2026 » / « 1er mars 2027 » -> « 1998-04-01 » ; autre format -> null
function parseFrDate(s) {
  const m = /(\d{1,2})(?:er)?\s+([a-zéûè]+)\.?\s+(\d{4})/i.exec(String(s || ''));
  if (m) {
    const mo = MONTHS[norm(m[2])];
    return mo ? `${m[3]}-${String(mo).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}` : null;
  }
  const d = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s || ''));
  return d ? `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : null;
}

const pageClub = (html) => { const m = /<title>([\s\S]*?)<\/title>/i.exec(String(html || '')); return m ? text(m[1]) : ''; };
const isClubPage = (html, expect) => norm(pageClub(html)).includes(norm(expect));
const rowsOf = (table) => String(table || '').split(/<tr class="(?:odd|even)[^"]*">/).slice(1);
const playerLink = (row) => /<a[^>]*href="\/([^"/]+)\/profil\/spieler\/(\d+)"[^>]*>\s*([^<]+?)\s*<\/a>/.exec(row);

/** Page « effectif détaillé » d'un club -> [{ tmId, name, num, born, value, prev, url }] */
function parseSquad(html) {
  const s = String(html || '');
  const i = s.indexOf('class="items"');
  if (i < 0) return [];
  const out = [];
  for (const row of rowsOf(s.slice(i))) {
    const a = playerLink(row);
    if (!a) continue;
    const v = /class="rechts hauptlink"[^>]*>\s*(?:<a[^>]*>)?\s*([^<]*)/.exec(row);
    const prev = /Valeur marchande pr[ée]c[ée]dente\s*:\s*([^"]+)"/i.exec(row);
    const num = /rn_nummer"?>\s*(\d+)\s*</.exec(row);
    const born = /<td class="zentriert">\s*([^<(]+?)\s*\(\d+\)\s*<\/td>/.exec(row);
    out.push({
      tmId: a[2], name: decode(a[3]).trim(), num: num ? num[1] : null, born: born ? parseFrDate(born[1]) : null,
      value: v ? parseValue(v[1]) : null, prev: prev ? parseValue(decode(prev[1])) : null,
      url: `${SITE}/${a[1]}/profil/spieler/${a[2]}`,
    });
  }
  return out;
}

const kindOf = (group, reason) => {
  const g = norm(group), r = norm(reason);
  if (/suspen|carton|sperre/.test(g) || /suspen|carton (rouge|jaune)|accumulation/.test(r)) return 'suspendu';
  if (/incert|dout/.test(g) || /incert|dout/.test(r)) return 'incertain';
  if (/bless|malad/.test(g) || /bless|malad|ruptur|fractur|dechir|entorse|operation|lesion|contusion|probleme|douleur|commotion|elongation|pubalgie|virus|grippe|reprise|convalesc/.test(r)) return 'blesse';
  return 'autre';
};
// Cellules d'une ligne après le bloc « joueur » (qui est lui-même un petit tableau imbriqué)
const cellsAfterPlayer = (row) => {
  const i = row.indexOf('</table>');
  const tail = i < 0 ? row : row.slice(i + 8);
  const end = tail.indexOf('</tr>');
  return [...(end < 0 ? tail : tail.slice(0, end)).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
};
/**
 * Page « suspensions et blessures » d'un club ->
 *   { absences: [{ tmId, name, kind, group, reason, since, until, untilText, missed, url }], risks: [{ tmId, name, yellows, apps, url }] }
 * `kind` : blesse | suspendu | incertain | autre. Les dates illisibles restent en texte (`untilText`), jamais devinées.
 * `risks` : le tableau « risque de suspension » du site (joueurs à un carton jaune de la suspension).
 */
function parseAbsences(html) {
  const s = String(html || '');
  const out = { absences: [], risks: [] };
  const cut = s.search(/Risque de suspension\s*<\/h2>/i);
  const main = cut > 0 ? s.slice(0, cut) : s;
  const i = main.indexOf('class="items"');
  if (i >= 0) {
    const table = main.slice(i);
    const marks = [...table.matchAll(/<td class="extrarow[^"]*"[^>]*>([\s\S]*?)<\/td>|<tr class="(?:odd|even)[^"]*">/g)];
    let group = '';
    marks.forEach((m, k) => {
      if (m[1] != null) { group = text(m[1]); return; }
      const row = table.slice(m.index + m[0].length, k + 1 < marks.length ? marks[k + 1].index : table.length);
      const a = playerLink(row);
      if (!a) return;
      const [, reason, since, until, missed] = cellsAfterPlayer(row); // âge, raison, depuis, jusqu'à, matchs manqués
      const to = parseFrDate(until);
      out.absences.push({
        tmId: a[2], name: decode(a[3]).trim(), kind: kindOf(group, reason), group: group || null, reason: reason && reason !== '-' ? reason.slice(0, 80) : null,
        since: parseFrDate(since), until: to, untilText: !to && until && !/^[-?]*$/.test(until) ? until.slice(0, 40) : null,
        missed: /^\d+$/.test(missed || '') ? Number(missed) : null,
        url: `${SITE}/${a[1]}/profil/spieler/${a[2]}`,
      });
    });
  }
  if (cut > 0) {
    const rest = s.slice(cut);
    const j = rest.indexOf('class="items"');
    if (j >= 0) {
      for (const row of rowsOf(rest.slice(j))) {
        const a = playerLink(row);
        if (!a) continue;
        const [, yellows, apps] = cellsAfterPlayer(row); // âge, cartons jaunes, apparitions, cartons par match
        out.risks.push({ tmId: a[2], name: decode(a[3]).trim(), yellows: /^\d+$/.test(yellows || '') ? Number(yellows) : null, apps: /^\d+$/.test(apps || '') ? Number(apps) : null, url: `${SITE}/${a[1]}/profil/spieler/${a[2]}` });
      }
    }
  }
  return out;
}

/**
 * Rapproche les joueurs lus sur la page d'un club avec ceux de l'effectif du même club dans l'app.
 * `ours` : [{ id, name, num, born, tmId }]. Renvoie { pairs: [[theirs, ours]], unmatched: [theirs] }.
 * Ordre : identifiant déjà connu, nom complet identique, puis date de naissance identique avec un mot du nom en commun,
 * puis nom inclus (« Abner » / « Abner Vinícius ») confirmé par le numéro ou la date de naissance. Tout candidat ambigu est écarté.
 */
function matchPlayers(theirs, ours) {
  const left = new Set(ours);
  const pairs = [], unmatched = [];
  const take = (t, o) => { pairs.push([t, o]); left.delete(o); };
  const todo = [];
  for (const t of theirs) {
    const known = [...left].filter((o) => o.tmId && String(o.tmId) === String(t.tmId));
    if (known.length === 1) take(t, known[0]); else todo.push(t);
  }
  const passes = [
    (t, o) => norm(o.name) === norm(t.name),
    (t, o) => !!t.born && o.born === t.born && norm(o.name).split(' ').some((w) => w.length > 2 && norm(t.name).split(' ').includes(w)),
    (t, o) => {
      const a = norm(o.name).split(' '), b = norm(t.name).split(' ');
      const sub = a.every((w) => b.includes(w)) || b.every((w) => a.includes(w));
      return sub && ((!!t.born && o.born === t.born) || (!!t.num && !!o.num && String(o.num) === String(t.num) && (!t.born || !o.born)));
    },
    (t, o) => !!t.born && o.born === t.born && !!t.num && String(o.num) === String(t.num), // même date de naissance et même numéro dans le même club
  ];
  let rest = todo;
  for (const ok of passes) {
    const next = [];
    for (const t of rest) {
      const c = [...left].filter((o) => ok(t, o));
      if (c.length === 1 && rest.filter((x) => ok(x, c[0])).length === 1) take(t, c[0]); else next.push(t);
    }
    rest = next;
  }
  unmatched.push(...rest);
  return { pairs, unmatched };
}

async function fetchPage(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'fr-FR,fr', accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Transfermarkt indisponible (${res.status})`);
  return res.text();
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function polite(url) { // jamais plus d'une page toutes les 2 s
  const wait = last + 2000 - Date.now();
  if (wait > 0) await pause(wait);
  try { return await fetchPage(url); } finally { last = Date.now(); }
}
/** Effectif et valeurs d'un club (identifiant du flux des matchs). Lève une erreur si la page n'est pas celle du club attendu. */
async function fetchSquad(teamExt, season) {
  const c = CLUBS[teamExt];
  if (!c || !c.tm) throw new Error('Club sans correspondance Transfermarkt vérifiée');
  const html = await polite(squadUrl(c.tm, season));
  if (!isClubPage(html, c.expect)) throw new Error(`Page inattendue pour le club ${teamExt} : « ${pageClub(html).slice(0, 60)} »`);
  return { url: squadUrl(c.tm, season), players: parseSquad(html) };
}
async function fetchAbsences(teamExt) {
  const c = CLUBS[teamExt];
  if (!c || !c.tm) throw new Error('Club sans correspondance Transfermarkt vérifiée');
  const html = await polite(absencesUrl(c.tm));
  if (!isClubPage(html, c.expect)) throw new Error(`Page inattendue pour le club ${teamExt} : « ${pageClub(html).slice(0, 60)} »`);
  return { url: absencesUrl(c.tm), ...parseAbsences(html) };
}

module.exports = { NAME: 'Transfermarkt', SITE, CLUBS, enabled, squadUrl, absencesUrl, parseValue, parseFrDate, pageClub, isClubPage, parseSquad, parseAbsences, matchPlayers, fetchSquad, fetchAbsences };
