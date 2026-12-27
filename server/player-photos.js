'use strict';
// Photos des joueurs de Ligue 1, servies depuis notre propre domaine.
//
// Trois origines, dans cet ordre de priorité :
//   1. une photo choisie par l'administrateur ;
//   2. Wikimedia Commons, via Wikidata : photos sous licence libre, affichées avec le nom de l'auteur et la licence
//      (c'est une obligation de ces licences). Le joueur est reconnu par sa date de naissance ET son nom.
//      On prend la photo la plus récente dont le titre désigne ce joueur et lui seul. Les vues de match, où l'on
//      ne sait pas qui est qui, ne sont jamais posées toutes seules : l'administrateur les choisit et les recadre ;
//   3. seulement si PLAYER_PHOTOS=all : le portrait fourni par le flux de données, quand il existe (une petite
//      minorité de joueurs ; ces portraits ne sont pas sous licence libre, d'où le réglage à part).
// Un joueur sans photo fiable garde sa vignette à numéro : on préfère ne rien afficher plutôt que la tête d'un autre.
//
// PLAYER_PHOTOS : wikimedia (par défaut) · all (ajoute les portraits du flux) · off (aucune photo).
// Seuls des dates de naissance et des noms de fichiers publics partent vers Wikimedia, avec un nom de client générique.
const fs = require('fs');
const path = require('path');
const { db, get, all, run, DB_FILE } = require('./db');
const { now } = require('./time');
const P = require('./players-parse');
const { cleanJpeg } = require('./photos');

const MODE = ['off', 'all'].includes(process.env.PLAYER_PHOTOS) ? process.env.PLAYER_PHOTOS : 'wikimedia';
// Base en mémoire (tests) sans dossier de données : rien à écrire sur le disque, donc pas de photos
const ON = MODE !== 'off' && !(DB_FILE === ':memory:' && !process.env.DATA_DIR);
const DIR = path.join(process.env.DATA_DIR || path.dirname(DB_FILE), 'player-photos');
const UA = process.env.PHOTOS_UA || 'football-predictions-app/1.0';
const DAY = 24 * 3600e3;
const RECHECK = 30 * DAY; // un joueur sans photo est recherché de nouveau un mois plus tard
const MANUAL = 'Choisie par l\'administrateur', COMMONS = 'Wikimedia Commons', FEED = 'ESPN';

db.exec(`
CREATE TABLE IF NOT EXISTS player_photos (
  player_id INTEGER PRIMARY KEY,
  v INTEGER,              -- version du fichier (NULL : pas de photo)
  ext TEXT,
  source TEXT,
  author TEXT,
  license TEXT,
  license_url TEXT,
  page TEXT,
  hint TEXT,              -- adresse du portrait annoncée par le flux de données
  blocked INTEGER NOT NULL DEFAULT 0, -- photo retirée par l'administrateur : on ne la remet pas toute seule
  checked_at TEXT
);
`);

for (const col of ['year INTEGER', 'algo INTEGER', 'picked INTEGER']) { // year : année de la prise de vue ; picked : choisie à la main dans Commons
  try { db.exec(`ALTER TABLE player_photos ADD COLUMN ${col}`); } catch { /* colonne déjà là */ }
}
const ALGO = 2; // à augmenter quand la recherche s'améliore : les photos déjà trouvées seront revues

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = () => new Date(now()).toISOString();
const bump = () => { try { require('./players').touch(); } catch { /* module joueurs pas encore chargé */ } };
// Deux tailles par joueur : la grande pour la fiche, la petite (suffixe -s) pour les listes
const fileOf = (id, ext, small = false) => path.join(DIR, `${id}${small ? '-s' : ''}.${ext}`);
const urlOf = (r, small = false) => (ON && r && r.v && r.ext ? `/player-photos/${r.player_id}${small ? '-s' : ''}.${r.ext}?v=${r.v}` : null);
const HINT = /^https:\/\/a\.espncdn\.com\/i\/headshots\/soccer\/players\/full\/\d+\.png$/;

/** Photos connues : joueur -> { url, small, source, author, license, licenseUrl, page } */
function map() {
  const out = new Map();
  if (!ON) return out;
  for (const r of all('SELECT * FROM player_photos WHERE v IS NOT NULL')) {
    if (MODE !== 'all' && r.source === FEED) continue;
    out.set(r.player_id, { url: urlOf(r), small: urlOf(r, true), source: r.source, author: r.author || undefined, license: r.license || undefined, licenseUrl: r.license_url || undefined, page: r.page || undefined, year: r.year || undefined });
  }
  return out;
}

// --- Fichiers ---------------------------------------------------------------------------------------------------
const kindOf = (buf) => (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : buf.length > 8 && buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'png' : null);
function store(playerId, buf, meta, small = null) {
  const ext = kindOf(buf);
  if (!ext || buf.length < 300 || buf.length > 700e3) return false;
  if (!small || kindOf(small) !== ext || small.length > buf.length) small = buf; // pas de vignette exploitable : la grande sert aussi dans les listes
  fs.mkdirSync(DIR, { recursive: true });
  for (const [data, isSmall] of [[buf, false], [small, true]]) {
    const file = fileOf(playerId, ext, isSmall);
    fs.writeFileSync(file + '.tmp', data, { mode: 0o644 });
    fs.renameSync(file + '.tmp', file);
    try { fs.unlinkSync(fileOf(playerId, ext === 'jpg' ? 'png' : 'jpg', isSmall)); } catch { /* pas d'ancien fichier */ }
  }
  run(`INSERT INTO player_photos(player_id, v, ext, source, author, license, license_url, page, year, picked, algo, blocked, checked_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,0,?)
       ON CONFLICT(player_id) DO UPDATE SET v = excluded.v, ext = excluded.ext, source = excluded.source, author = excluded.author, license = excluded.license,
         license_url = excluded.license_url, page = excluded.page, year = excluded.year, picked = excluded.picked, algo = excluded.algo, blocked = 0, checked_at = excluded.checked_at`,
  playerId, Date.now(), ext, meta.source, meta.author || null, meta.license || null, meta.licenseUrl || null, meta.page || null, meta.year || null, meta.picked ? 1 : 0, ALGO, iso());
  return true;
}
// « Cherché, rien trouvé » : on repassera dans un mois. `soon` : la recherche a échoué (service indisponible), on repasse dans 6 heures.
const checked = (playerId, soon = false) => run(`INSERT INTO player_photos(player_id, algo, checked_at) VALUES(?, ?, ?) ON CONFLICT(player_id) DO UPDATE SET algo = excluded.algo, checked_at = excluded.checked_at`,
  playerId, ALGO, soon ? new Date(now() - RECHECK + 6 * 3600e3).toISOString() : iso());

async function download(url, tries = 2) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
    if (res.status === 429 && i + 1 < tries) { await sleep(4000); continue; }
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return kindOf(buf) ? buf : null;
  }
  return null;
}
async function getJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`photos indisponibles (${res.status})`);
  return res.json();
}

// --- Wikidata : qui est né ce jour-là, footballeur ? ---------------------------------------------
const sparql = (dobs) => `SELECT ?p ?pLabel ?dob ?img ?cat (GROUP_CONCAT(DISTINCT ?alt; separator="|") AS ?alts) WHERE {
  VALUES ?dob { ${dobs.map((d) => `"${d}T00:00:00Z"^^xsd:dateTime`).join(' ')} }
  ?p wdt:P569 ?dob; wdt:P106 wd:Q937857.
  OPTIONAL { ?p wdt:P18 ?img. }
  OPTIONAL { ?p wdt:P373 ?cat. }
  OPTIONAL { ?p skos:altLabel ?alt FILTER(LANG(?alt) IN ("fr", "en", "es", "pt")) }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en". }
} GROUP BY ?p ?pLabel ?dob ?img ?cat`;

/** Réponse de Wikidata -> candidats { qid, dob, names[], file, cat } ; file : photo principale, cat : catégorie Commons (l'une ou l'autre peut manquer) */
function parseCandidates(json) {
  const seen = new Map();
  for (const b of (json && json.results && json.results.bindings) || []) {
    const qid = String((b.p || {}).value || '').split('/').pop();
    const img = String((b.img || {}).value || '');
    const m = /Special:FilePath\/(.+)$/.exec(img);
    if (!/^Q\d+$/.test(qid) || seen.has(qid)) continue;
    let file = null;
    if (m) try { file = decodeURIComponent(m[1]).replace(/_/g, ' '); } catch { /* nom illisible : on fera sans */ }
    const names = [(b.pLabel || {}).value, ...String((b.alts || {}).value || '').split('|')].map(P.norm).filter(Boolean);
    seen.set(qid, { qid, dob: String((b.dob || {}).value || '').slice(0, 10), names: [...new Set(names)], file, cat: String((b.cat || {}).value || '') || null });
  }
  return [...seen.values()];
}

// Même date de naissance : il reste à reconnaître le nom. « Abner » = « Abner Vinícius », « E. Lepaul » ≠ « Lucas Lepaul ».
function nameScore(ours, theirs) {
  const a = P.norm(ours).split(' ').filter(Boolean), b = theirs.split(' ').filter(Boolean);
  if (!a.length || !b.length) return 0;
  if (a.join(' ') === b.join(' ')) return 1;
  const sb = new Set(b), shared = a.filter((t) => sb.has(t));
  if (!shared.some((t) => t.length >= 3)) return 0;
  // Les mots qui ne se retrouvent pas en face ne doivent pas contredire : un prénom différent écarte un frère jumeau
  const restA = a.filter((t) => !sb.has(t)), sa = new Set(a), restB = b.filter((t) => !sa.has(t));
  if (restA.length && restB.length) {
    const initials = restA.every((t) => t.length === 1 && restB.some((u) => u[0] === t)) || restB.every((t) => t.length === 1 && restA.some((u) => u[0] === t));
    if (!initials) return shared.length >= 2 ? 0.5 : 0;
  }
  return shared.length / Math.max(a.length, b.length) * 0.5 + 0.5;
}
/** Associe nos joueurs aux candidats : même date de naissance, meilleur nom, et aucun doute entre deux personnes. */
function matchPlayers(players, candidates) {
  const out = new Map();
  for (const p of players) {
    if (!p.born) continue;
    const scored = candidates.filter((c) => c.dob === p.born).map((c) => ({ c, s: Math.max(0, ...c.names.map((n) => nameScore(p.name, n))) })).filter((x) => x.s >= 0.6).sort((x, y) => y.s - x.s);
    if (!scored.length || (scored[1] && scored[1].s === scored[0].s)) continue;
    out.set(p.id, scored[0].c);
  }
  return out;
}

// --- Commons : la vignette, l'auteur, la licence ------------------------------------------------------------------
const text = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
// Année de la prise de vue : la date déclarée, sinon une année écrite dans le titre
const yearOf = (date, title) => { const ok = (y) => (y >= 2005 && y <= new Date(now()).getUTCFullYear() + 1 ? y : null); for (const s of [text(date), String(title || '')]) for (const m of s.matchAll(/(?<!\d)(20\d\d)(?!\d)/g)) if (ok(Number(m[1]))) return Number(m[1]); return null; };
function parseImageInfo(json) {
  const out = new Map();
  for (const p of Object.values((json && json.query && json.query.pages) || {})) {
    const ii = p.imageinfo && p.imageinfo[0];
    if (!ii || !ii.thumburl || !p.title) continue;
    const md = ii.extmetadata || {};
    const license = text((md.LicenseShortName || {}).value).slice(0, 40);
    if (!license) continue; // pas de licence lisible : on s'abstient
    let thumb;
    try { const u = new URL(ii.thumburl); if (!/(^|\.)wikimedia\.org$/.test(u.hostname) || u.protocol !== 'https:') continue; u.search = ''; thumb = u.toString(); } catch { continue; }
    const licenseUrl = /^https?:\/\/(creativecommons\.org|commons\.wikimedia\.org|www\.gnu\.org)\//.test((md.LicenseUrl || {}).value || '') ? md.LicenseUrl.value.replace(/^http:/, 'https:') : null;
    const w = Number(ii.width) || 0, hh = Number(ii.height) || 0;
    const big = (px) => (w && w <= px ? null : /\/\d{3,4}px-[^/]+$/.test(thumb) ? thumb.replace(/\/\d{3,4}px-([^/]+)$/, `/${px}px-$1`) : null);
    // La même image en 120 px de large pour les listes (tailles standard de Wikimedia)
    const small = /\/\d{3,4}px-[^/]+$/.test(thumb) ? thumb.replace(/\/\d{3,4}px-([^/]+)$/, '/120px-$1') : null;
    out.set(p.title.replace(/^File:/, '').replace(/_/g, ' '), {
      file: p.title.replace(/^File:/, '').replace(/_/g, ' '), thumb, small, large: big(960) || thumb, w, h: hh, mime: ii.mime || null, year: yearOf((md.DateTimeOriginal || {}).value, p.title), license, licenseUrl,
      author: text((md.Artist || {}).value).slice(0, 80) || 'auteur inconnu',
      page: /^https:\/\/commons\.wikimedia\.org\/wiki\//.test(ii.descriptionurl || '') ? ii.descriptionurl : null,
    });
  }
  return out;
}
const INFO_Q = { action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '330', iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|DateTimeOriginal' };
async function imageInfo(files) {
  const out = new Map();
  for (let i = 0; i < files.length; i += 40) {
    const qs = new URLSearchParams({ ...INFO_Q, titles: files.slice(i, i + 40).map((f) => `File:${f}`).join('|') });
    for (const [k, v] of parseImageInfo(await getJson(`https://commons.wikimedia.org/w/api.php?${qs}`))) out.set(k, v);
    if (i + 40 < files.length) await sleep(500);
  }
  return out;
}

/** Toutes les photos libres d'une personne : sa photo principale, sa catégorie Commons, et les fichiers qui la déclarent comme sujet. */
async function filesOf(c, { deep = true } = {}) {
  const out = new Map(), add = (m) => { for (const [k, v] of m) if (!out.has(k) && /^image\/(jpeg|png)$/.test(v.mime || 'image/jpeg')) out.set(k, v); };
  if (c.file) add(await imageInfo([c.file]));
  if (!deep) return out;
  const more = [];
  if (c.cat) more.push({ generator: 'categorymembers', gcmtitle: `Category:${c.cat}`, gcmtype: 'file', gcmlimit: '50', gcmsort: 'timestamp', gcmdir: 'desc' });
  if (/^Q\d+$/.test(c.qid || '')) more.push({ generator: 'search', gsrsearch: `haswbstatement:P180=${c.qid}`, gsrnamespace: '6', gsrlimit: '50', gsrsort: 'create_timestamp_desc' });
  for (const q of more) { await sleep(300); add(parseImageInfo(await getJson(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ ...INFO_Q, ...q })}`))); }
  return out;
}
// Le titre désigne-t-il ce joueur et lui seul ? « Mason Greenwood 2026 (cropped) » oui ; « PSG - OM, 8 février 2026 (41) » non.
const FILLER = new Set('cropped crop recadre portrait footballer football footballeur soccer player joueur en in at de du le la les of the by vor nach fc wikimedia commons jpg jpeg png img dsc photo janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre january february march april may june july august september october november december'.split(' '));
function titleIs(file, names) {
  const raw = String(file).replace(/\.[a-z]+$/i, '');
  if (/(^|\s)(vs?\.?|contre|against|x|et|and|with|avec|und|y)(\s|$)|&|\s[-–]\s/i.test(raw)) return false; // deux équipes ou deux personnes
  const words = P.norm(raw).split(' ').filter(Boolean);
  return names.some((n) => {
    const t = n.split(' ').filter(Boolean);
    if (t.length < 2 || !t.every((x) => words.includes(x))) return false;
    return words.filter((x) => !t.includes(x) && !/^\d+$/.test(x) && !FILLER.has(x)).length <= 3;
  });
}
/** La photo à poser toute seule : la plus récente parmi les photos sûres. La photo principale de Wikidata est toujours sûre. */
function bestFile(c, files) {
  const score = (f) => (f.year || 2000) * 10 + (/crop|recadr/i.test(f.file) ? 4 : 0) + (f.file === c.file ? 3 : 0) + (f.h >= f.w ? 2 : 0);
  const sure = [...files.values()].filter((f) => f.file === c.file || (titleIs(f.file, c.names) && f.w >= 250 && f.h >= 250 && f.w / f.h <= 1.4));
  return sure.sort((a, b) => score(b) - score(a))[0] || null;
}

// --- Recherche pour un club --------------------------------------------------------------------------------------
// À chercher : sans photo, ou avec une photo libre trouvée automatiquement (une plus récente a pu paraître). Jamais celles choisies à la main.
const DUE = `p.gone = 0 AND COALESCE(ph.blocked, 0) = 0 AND (ph.v IS NULL OR (ph.source = '${COMMONS}' AND COALESCE(ph.picked, 0) = 0)) AND (ph.checked_at IS NULL OR ph.checked_at < ? OR COALESCE(ph.algo, 1) < ${ALGO})`;
const pendingOf = (teamId) => all(`SELECT p.id, p.name, p.born, ph.hint, ph.v, ph.page FROM players p LEFT JOIN player_photos ph ON ph.player_id = p.id WHERE p.team_id = ? AND ${DUE}`,
  teamId, new Date(now() - RECHECK).toISOString());

async function refreshTeam(teamId) {
  if (!ON) return { found: 0, checked: 0 };
  const players = pendingOf(teamId);
  if (!players.length) return { found: 0, checked: 0 };
  let found = 0;
  const done = new Set(), failed = new Set(); // failed : photo repérée mais téléchargement refusé, à retenter bientôt
  const dobs = [...new Set(players.map((p) => p.born).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')))];
  if (dobs.length) {
    const cands = parseCandidates(await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql(dobs))}`));
    const matched = matchPlayers(players, cands);
    const had = new Map(players.map((p) => [p.id, p]));
    for (const [id, c] of matched) {
      let ii;
      try { ii = bestFile(c, await filesOf(c)); } catch { failed.add(id); await sleep(1000); continue; }
      if (!ii) continue;
      const old = had.get(id);
      if (old.v && ii.page && old.page === ii.page) { run('UPDATE player_photos SET year = ? WHERE player_id = ?', ii.year || null, id); continue; } // déjà la meilleure
      const buf = await download(ii.thumb).catch(() => null);
      const small = buf && ii.small ? await download(ii.small).catch(() => null) : null;
      if (buf && store(id, buf, { source: COMMONS, author: ii.author, license: ii.license, licenseUrl: ii.licenseUrl, page: ii.page, year: ii.year }, small)) { found++; done.add(id); } else if (!buf) failed.add(id);
      await sleep(350);
    }
  }
  if (MODE === 'all') {
    for (const p of players) {
      if (done.has(p.id) || p.v || !HINT.test(p.hint || '')) continue;
      const buf = await download(p.hint).catch(() => null);
      const small = buf ? await download(`https://a.espncdn.com/combiner/i?img=${new URL(p.hint).pathname}&w=120&h=87`).catch(() => null) : null;
      if (buf && kindOf(buf) === 'png' && store(p.id, buf, { source: FEED }, small)) { found++; done.add(p.id); }
      await sleep(250);
    }
  }
  for (const p of players) if (!done.has(p.id)) checked(p.id, failed.has(p.id));
  if (found) bump();
  return { found, checked: players.length };
}

let busy = false;
/** Tous les clubs (rattrapage, bouton de l'admin) : poli, un club après l'autre. */
async function refreshAll({ log, max = 40 } = {}) {
  if (!ON || busy) return { found: 0, checked: 0, clubs: 0, errors: 0 };
  busy = true;
  const out = { found: 0, checked: 0, clubs: 0, errors: 0 };
  try {
    for (const t of all('SELECT DISTINCT team_id AS id FROM players WHERE gone = 0 AND team_id IS NOT NULL').slice(0, max)) {
      if (!pendingOf(t.id).length) continue;
      try { const r = await refreshTeam(t.id); out.found += r.found; out.checked += r.checked; out.clubs++; if (log) log(`club ${t.id} : ${r.found} photo(s) sur ${r.checked} joueur(s) cherché(s)`); } catch (e) { out.errors++; if (log) log(`club ${t.id} : ${e.message}`); }
      await sleep(1500);
    }
  } finally { busy = false; }
  return out;
}
/** À chaque passage de la synchronisation : un seul club, pour ne jamais insister auprès de Wikimedia. */
async function tick() {
  if (!ON || busy) return;
  const t = get(`SELECT p.team_id AS id FROM players p LEFT JOIN player_photos ph ON ph.player_id = p.id
    WHERE p.team_id IS NOT NULL AND ${DUE} LIMIT 1`, new Date(now() - RECHECK).toISOString());
  if (!t) return;
  busy = true;
  try { const r = await refreshTeam(t.id); if (r.found) console.log(`[photos] ${r.found} photo(s) de joueur enregistrée(s)`); } catch (e) {
    for (const p of pendingOf(t.id)) checked(p.id, true); // service indisponible : on réessaiera dans quelques heures, pas tout de suite
    console.warn('[photos]', e.message);
  } finally { busy = false; }
}

// --- L'administrateur choisit parmi toutes les photos libres d'un joueur, et recadre sur le visage -----------------
const oops = (msg, status = 400) => { const e = new Error(msg); e.status = status; return e; };
const shown = new Map(); // adresses proposées récemment : le relais d'images n'en sert aucune autre
async function candidates(playerId) {
  const p = get('SELECT id, name, born FROM players WHERE id = ?', playerId);
  if (!p) throw oops('Joueur introuvable.', 404);
  if (!ON) throw oops('Les photos de joueurs sont désactivées sur ce serveur.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.born || '')) return { items: [] };
  let files;
  try {
    const c = matchPlayers([p], parseCandidates(await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql([p.born]))}`))).get(p.id);
    files = c ? [...(await filesOf(c)).values()] : [];
  } catch { throw oops('Wikimedia ne répond pas. Réessaie dans quelques minutes.', 503); }
  files.sort((a, b) => (b.year || 0) - (a.year || 0));
  if (shown.size > 3000) shown.clear();
  return { items: files.slice(0, 60).map((f) => { shown.set(f.file, f); return { file: f.file, year: f.year, author: f.author, license: f.license }; }) };
}
async function relay(file, large) {
  const f = shown.get(String(file || ''));
  if (!f) throw oops('Image inconnue : rouvre la liste des photos.', 404);
  const buf = await download(large ? f.large : f.thumb).catch(() => null);
  if (!buf) throw oops('Image indisponible pour le moment.', 503);
  return { type: kindOf(buf) === 'png' ? 'image/png' : 'image/jpeg', buf };
}
/** Où en est la couverture : combien de photos, combien de la saison, et qui n'en a pas (les plus utilisés d'abord). */
function coverage() {
  const d = new Date(now()), year = d.getUTCFullYear() - (d.getUTCMonth() < 6 ? 1 : 0), have = map(); // en janvier, une photo de l'an dernier est encore de la saison
  const list = all('SELECT p.id, p.name, p.team_id AS teamId, COALESCE(SUM(m.minutes), 0) AS min FROM players p LEFT JOIN player_matches m ON m.player_id = p.id WHERE p.gone = 0 GROUP BY p.id ORDER BY min DESC, p.name');
  const items = list.map((p) => { const x = have.get(p.id); return { id: p.id, name: p.name, teamId: p.teamId, min: p.min, ph: x ? x.small : null, year: x ? x.year || null : null, own: x ? x.source === MANUAL : false }; });
  return { year, total: items.length, with: items.filter((x) => x.ph).length, fresh: items.filter((x) => x.ph && (x.year >= year || x.own)).length, items: items.filter((x) => !x.ph || (!x.own && !(x.year >= year))) };
}

// --- Le flux annonce un portrait ; l'administrateur choisit ou retire une photo ---------------------------------
function hint(playerId, url) {
  if (!HINT.test(url || '')) return;
  run(`INSERT INTO player_photos(player_id, hint) VALUES(?, ?) ON CONFLICT(player_id) DO UPDATE SET hint = excluded.hint`, playerId, url);
}
function saveManual(playerId, dataUrl, smallUrl, from) {
  const bad = (msg) => { const e = new Error(msg); e.status = 400; return e; };
  if (!ON) throw bad('Les photos de joueurs sont désactivées sur ce serveur.');
  if (!get('SELECT 1 AS x FROM players WHERE id = ?', playerId)) { const e = new Error('Joueur introuvable.'); e.status = 404; throw e; }
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m || m[1].length > 190e3) throw bad('Image illisible ou trop lourde : envoie une photo JPEG.');
  const { data } = cleanJpeg(Buffer.from(m[1], 'base64'));
  const ms = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(smallUrl || ''));
  let small = null;
  if (ms && ms[1].length < 60e3) { try { small = cleanJpeg(Buffer.from(ms[1], 'base64')).data; } catch { small = null; } }
  // Photo prise dans Commons : l'auteur et la licence suivent (l'app les affiche), d'après nos propres données
  const f = from ? shown.get(String(from)) : null;
  if (from && !f) throw bad('Photo inconnue : rouvre la liste des photos libres.');
  if (!store(playerId, data, f ? { source: COMMONS, author: f.author, license: f.license, licenseUrl: f.licenseUrl, page: f.page, year: f.year, picked: true } : { source: MANUAL }, small)) throw bad('Image illisible.');
  bump();
  return { photo: map().get(playerId) || null };
}
function remove(playerId) {
  const r = get('SELECT ext FROM player_photos WHERE player_id = ?', playerId);
  if (r && r.ext) for (const small of [false, true]) { try { fs.unlinkSync(fileOf(playerId, r.ext, small)); } catch { /* déjà supprimée */ } }
  run(`INSERT INTO player_photos(player_id, blocked, checked_at) VALUES(?, 1, ?) ON CONFLICT(player_id) DO UPDATE SET v = NULL, ext = NULL, source = NULL, author = NULL, license = NULL, license_url = NULL, page = NULL, year = NULL, picked = 0, blocked = 1, checked_at = excluded.checked_at`, playerId, iso());
  bump();
  return { photo: null };
}
/** L'administrateur relance la recherche automatique pour un joueur dont il avait retiré la photo. */
function unblock(playerId) { run('UPDATE player_photos SET blocked = 0, picked = 0, checked_at = NULL WHERE player_id = ?', playerId); return { ok: true }; }

const count = () => map().size;
/** Page « Crédits photos » : chaque photo affichée, son auteur et sa licence. */
function credits() {
  const shown = map();
  return all('SELECT p.id, p.name, p.team_id FROM players p JOIN player_photos ph ON ph.player_id = p.id WHERE ph.v IS NOT NULL ORDER BY p.search')
    .filter((p) => shown.has(p.id)).map((p) => { const x = shown.get(p.id); return { id: p.id, name: p.name, teamId: p.team_id, ph: x.small, source: x.source, author: x.author, license: x.license, licenseUrl: x.licenseUrl, page: x.page, year: x.year }; });
}

module.exports = { titleIs, bestFile, candidates, relay, coverage, ON, MODE, DIR, MANUAL, COMMONS, FEED, map, hint, tick, refreshTeam, refreshAll, saveManual, remove, unblock, count, credits, parseCandidates, parseImageInfo, matchPlayers, nameScore, sparql };
