'use strict';
// Photos des joueurs : rapprochement par date de naissance et nom, crédits, service des fichiers, choix de l'administrateur.
// Aucun appel réseau : Wikidata, Wikimedia Commons et les téléchargements sont simulés.
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DB_FILE = ':memory:';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cliquebet-photos-'));
process.env.SYNC = 'off';
process.env.PUSH = 'off';
process.env.DETAILS = 'off';
process.env.HIGHLIGHTS = 'off';
process.env.FAKE_NOW = '2026-12-23T12:00:00Z';
delete process.env.PLAYER_PHOTOS;
delete process.env.MARKET_VALUES;

const test = require('node:test');
const assert = require('node:assert/strict');
const sync = require('../server/sync');
const { get, run } = require('../server/db');
const P = require('../server/players-parse');
const players = require('../server/players');
const photos = require('../server/player-photos');
const app = require('../server/index');

sync.upsertEvents(require('./fixtures/season-2026.json'));
const ROSTER = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'players-roster.json'), 'utf8'));
const AVATAR = Buffer.from(fs.readFileSync(path.join(__dirname, 'fixtures', 'avatar-64.txt'), 'utf8').trim(), 'base64');
const OM = get(`SELECT id FROM teams WHERE ext_id = '176'`).id;
players.applyRoster(OM, P.rosterPlayers(ROSTER));
const pid = (name) => get('SELECT id FROM players WHERE name = ?', name).id;

// --- Faux Wikidata, faux Commons, fausses images -----------------------------------------------------------------
const person = (q, label, dob, file, alts = '') => ({
  p: { value: `http://www.wikidata.org/entity/${q}` }, pLabel: { value: label }, dob: { value: `${dob}T00:00:00Z` },
  img: { value: `http://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}` }, alts: { value: alts },
});
const SPARQL = { results: { bindings: [
  person('Q1', 'Jeffrey de Lange', '1998-04-01', 'De Lange 2023.jpg'),
  person('Q2', 'Emerson Palmieri', '1994-08-03', 'Emerson 2019.jpg', 'Emerson|Emerson dos Santos'), // connu chez nous sous son seul prénom
  person('Q3', 'Jean Dupont', '1996-01-11', 'Dupont.jpg'), // né le même jour qu'Ulisses Garcia : ce n'est pas lui
  person('Q4', 'Amine Harit', '1997-06-18', 'Harit A.jpg'), person('Q5', 'Amine Harit', '1997-06-18', 'Harit B.jpg'), // deux homonymes : doute
  person('Q6', 'Timothy Weah', '2000-02-22', 'Weah.jpg'), // photo sans licence lisible
  person('Q7', 'Igor Paixão', '2000-06-28', 'Paixao.jpg'), // vignette annoncée sur un autre domaine
] } };
const page = (file, license, artist, thumbHost = 'thumb.wikimedia.org') => ({
  title: `File:${file}`,
  imageinfo: [{
    thumburl: `https://${thumbHost}/wikipedia/commons/thumb/a/ab/${file.replace(/ /g, '_')}/330px-${file.replace(/ /g, '_')}?utm_source=commons`,
    descriptionurl: `https://commons.wikimedia.org/wiki/File:${file.replace(/ /g, '_')}`,
    extmetadata: { ...(license ? { LicenseShortName: { value: license }, LicenseUrl: { value: 'http://creativecommons.org/licenses/by/2.0' } } : {}), Artist: { value: artist } },
  }],
});
const INFO = { query: { pages: {
  1: page('De Lange 2023.jpg', 'CC BY 2.0', '<a href="//commons.wikimedia.org/wiki/User:X">Carlo <b>Bruil</b> Fotografie</a>'),
  2: page('Emerson 2019.jpg', 'CC BY-SA 4.0', 'Amir &amp; Hosseini'),
  3: page('Weah.jpg', '', 'Quelqu\'un'),
  4: page('Paixao.jpg', 'CC BY 2.0', 'Quelqu\'un', 'images.exemple.test'),
} } };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1500, 7), Buffer.from([0xff, 0xd9])]);

const realFetch = global.fetch;
let calls = [];
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, opts);
  calls.push({ u, ua: ((opts || {}).headers || {})['user-agent'] });
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.startsWith('https://query.wikidata.org/sparql')) return json(SPARQL);
  if (u.startsWith('https://commons.wikimedia.org/w/api.php')) return json(INFO);
  if (u.startsWith('https://thumb.wikimedia.org/')) return new Response(JPEG, { status: 200 });
  return new Response('introuvable', { status: 404 });
};

let base, origin;
const server = app.listen(0);
test.before(async () => {
  await new Promise((r) => { if (server.listening) r(); else server.once('listening', r); });
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/api`;
});
test.after(() => { server.close(); global.fetch = realFetch; fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
function client() {
  let cookie = '';
  return async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'cliquebet', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}
const A = client(), B = client();

test('photos : un nom ne suffit pas, une date non plus — il faut les deux, sans doute possible', () => {
  assert.equal(photos.nameScore('Pierre-Emile Højbjerg', 'pierre emile hojbjerg'), 1);
  assert.ok(photos.nameScore('Emerson', 'emerson palmieri') >= 0.6, 'un joueur connu par son seul prénom est reconnu');
  assert.ok(photos.nameScore('E. Lepaul', 'esteban lepaul') >= 0.6, 'une initiale ne contredit pas le prénom');
  assert.equal(photos.nameScore('Lucas Lepaul', 'esteban lepaul'), 0, 'deux frères nés le même jour ne sont pas confondus');
  assert.ok(photos.nameScore('Jean Pierre Dupont', 'jean pierre martin') < 0.6);
  assert.equal(photos.nameScore('Li', 'li'), 1);
  assert.equal(photos.nameScore('Li Na', 'li wu'), 0);

  const cands = photos.parseCandidates(SPARQL);
  assert.equal(cands.length, 7);
  assert.deepEqual(cands[1], { qid: 'Q2', dob: '1994-08-03', names: ['emerson palmieri', 'emerson', 'emerson dos santos'], file: 'Emerson 2019.jpg', cat: null });
  const team = [{ id: 1, name: 'Jeffrey de Lange', born: '1998-04-01' }, { id: 2, name: 'Ulisses Garcia', born: '1996-01-11' }, { id: 3, name: 'Amine Harit', born: '1997-06-18' },
    { id: 4, name: 'Emerson', born: '1994-08-03' }, { id: 5, name: 'Jeffrey de Lange', born: null }, { id: 6, name: 'Jeffrey de Lange', born: '1998-04-02' }];
  const m = photos.matchPlayers(team, cands);
  assert.deepEqual([...m.keys()].sort(), [1, 4], 'ni l\'homonyme sans date, ni le voisin de date, ni le cas douteux');
  assert.equal(m.get(4).file, 'Emerson 2019.jpg');
});

test('photos : lecture de Commons (auteur sans balises, licence obligatoire, images de Wikimedia seulement)', () => {
  const info = photos.parseImageInfo(INFO);
  assert.deepEqual([...info.keys()].sort(), ['De Lange 2023.jpg', 'Emerson 2019.jpg']);
  const x = info.get('De Lange 2023.jpg');
  assert.equal(x.author, 'Carlo Bruil Fotografie');
  assert.equal(x.license, 'CC BY 2.0');
  assert.equal(x.licenseUrl, 'https://creativecommons.org/licenses/by/2.0');
  assert.equal(x.thumb, 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/De_Lange_2023.jpg/330px-De_Lange_2023.jpg', 'sans paramètres de suivi');
  assert.equal(x.small, 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/De_Lange_2023.jpg/120px-De_Lange_2023.jpg');
  assert.equal(info.get('Emerson 2019.jpg').author, 'Amir & Hosseini');
});

test('photos : recherche pour un club, fichiers servis depuis notre domaine, crédits affichés', async () => {
  assert.equal(photos.ON, true);
  assert.equal(photos.MODE, 'wikimedia');
  photos.hint(pid('Nayef Aguerd'), 'https://a.espncdn.com/i/headshots/soccer/players/full/123.png');
  photos.hint(pid('Nayef Aguerd'), 'https://ailleurs.exemple.test/123.png');
  const r = await photos.refreshTeam(OM);
  assert.deepEqual(r, { found: 2, checked: 14 });
  const wd = calls.find((c) => c.u.startsWith('https://query.wikidata.org/'));
  assert.ok(/1998-04-01/.test(decodeURIComponent(wd.u)) && !/Lange|Emerson|Harit/i.test(decodeURIComponent(wd.u)), 'seules des dates de naissance partent vers Wikidata');
  assert.ok(calls.every((c) => c.ua === 'football-predictions-app/1.0'), 'nom de client générique');
  assert.ok(calls.every((c) => !/espncdn|exemple\.test/.test(c.u)), 'ni portrait du flux (réglage à part), ni image hors Wikimedia');
  assert.ok(calls.some((c) => c.u.endsWith('/120px-De_Lange_2023.jpg')), 'une petite version pour les listes');

  const dl = pid('Jeffrey de Lange'), em = pid('Emerson');
  const map = photos.map();
  assert.deepEqual([...map.keys()].sort((a, b) => a - b), [dl, em].sort((a, b) => a - b));
  assert.ok(fs.existsSync(path.join(photos.DIR, `${dl}.jpg`)) && fs.existsSync(path.join(photos.DIR, `${dl}-s.jpg`)));

  assert.equal((await A('POST', '/auth/register', { username: 'Alice', password: 'secret1' })).status, 200); // 1re inscrite : admin
  assert.equal((await B('POST', '/auth/register', { username: 'Bob', password: 'secret2' })).status, 200);
  const sheet = (await B('GET', `/l1/players/${dl}`)).body;
  assert.match(sheet.player.photo.url, new RegExp(`^/player-photos/${dl}\\.jpg\\?v=\\d+$`));
  assert.deepEqual({ source: sheet.player.photo.source, author: sheet.player.photo.author, license: sheet.player.photo.license, page: sheet.player.photo.page },
    { source: 'Wikimedia Commons', author: 'Carlo Bruil Fotografie', license: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:De_Lange_2023.jpg' });
  assert.equal((await B('GET', `/l1/players/${pid('Amine Harit')}`)).body.player.photo, null, 'dans le doute, pas de photo');
  const dir = (await B('GET', '/l1/players?q=lange')).body.items;
  assert.match(dir[0].ph, new RegExp(`^/player-photos/${dl}-s\\.jpg\\?v=`));
  const squad = (await B('GET', `/l1/teams/${OM}/squad`)).body;
  assert.ok(squad.G.find((p) => p.id === dl).ph && !squad.M.find((p) => p.name === 'Amine Harit').ph);

  const img = await fetch(origin + dir[0].ph);
  assert.equal(img.status, 200);
  assert.match(img.headers.get('content-type'), /^image\/jpeg/);
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(JPEG));
  assert.equal((await fetch(`${origin}/player-photos/999999.jpg`)).status, 404);

  const credits = (await B('GET', '/l1/photo-credits')).body;
  assert.equal(credits.on, true);
  assert.deepEqual(credits.items.map((x) => [x.name, x.author, x.license]), [['Emerson', 'Amir & Hosseini', 'CC BY-SA 4.0'], ['Jeffrey de Lange', 'Carlo Bruil Fotografie', 'CC BY 2.0']]);

  calls = [];
  assert.deepEqual(await photos.refreshTeam(OM), { found: 0, checked: 0 }, 'déjà cherché : on ne repasse pas avant un mois');
  assert.equal(calls.length, 0);
});

test('photos : l\'administrateur choisit, retire, relance — et lui seul', async () => {
  const dl = pid('Jeffrey de Lange'), harit = pid('Amine Harit');
  const dataUrl = 'data:image/jpeg;base64,' + AVATAR.toString('base64');
  assert.equal((await B('PUT', `/admin/l1/players/${harit}/photo`, { photo: dataUrl })).status, 403);
  assert.equal((await A('PUT', `/admin/l1/players/${harit}/photo`, { photo: 'data:image/png;base64,iVBORw0KGgo=' })).status, 400);
  assert.equal((await A('PUT', '/admin/l1/players/999999/photo', { photo: dataUrl })).status, 404);
  const up = await A('PUT', `/admin/l1/players/${harit}/photo`, { photo: dataUrl, small: dataUrl });
  assert.equal(up.status, 200);
  assert.equal(up.body.photo.source, 'Choisie par l\'administrateur');
  const sheet = (await B('GET', `/l1/players/${harit}`)).body.player.photo;
  assert.ok(sheet.url && !sheet.author && !sheet.license);
  assert.equal((await fetch(origin + sheet.url)).status, 200);

  // Retirée par l'admin : elle ne revient pas toute seule, même quand la recherche repasse
  assert.equal((await A('DELETE', `/admin/l1/players/${dl}/photo`)).body.photo, null);
  assert.ok(!fs.existsSync(path.join(photos.DIR, `${dl}.jpg`)) && !fs.existsSync(path.join(photos.DIR, `${dl}-s.jpg`)));
  assert.equal((await B('GET', `/l1/players/${dl}`)).body.player.photo, null);
  run('UPDATE player_photos SET checked_at = NULL');
  await photos.refreshTeam(OM);
  assert.equal(photos.map().has(dl), false);
  // … sauf si l'admin relance lui-même la recherche pour ce joueur
  const again = await A('POST', `/admin/l1/players/${dl}/photo/search`);
  assert.equal(again.status, 200);
  assert.equal(again.body.photo.author, 'Carlo Bruil Fotografie');
  assert.equal((await B('POST', `/admin/l1/players/${dl}/photo/search`)).status, 403);
});

test('photos : service indisponible, on réessaie dans quelques heures et pas dans un mois', async () => {
  const { now } = require('../server/time');
  const dl = pid('Jeffrey de Lange');
  run('DELETE FROM player_photos');
  const mock = global.fetch;
  global.fetch = async (url, opts) => (String(url).startsWith('https://') ? new Response('panne', { status: 503 }) : mock(url, opts));
  try { await photos.tick(); } finally { global.fetch = mock; }
  assert.equal(photos.map().size, 0);
  const at = Date.parse(get('SELECT checked_at FROM player_photos WHERE player_id = ?', dl).checked_at);
  const waitHours = (at + 30 * 24 * 3600e3 - now()) / 3600e3;
  assert.ok(waitHours > 5 && waitHours < 7, `nouvel essai dans ${waitHours} h`);
  assert.deepEqual(await photos.refreshTeam(OM), { found: 0, checked: 0 }, 'pas de nouvel essai immédiat');
  run('UPDATE player_photos SET checked_at = NULL');
  await photos.tick();
  assert.equal(photos.map().has(dl), true, 'au créneau suivant, la photo arrive');
});

test('photos : le portrait du flux est noté, jamais une adresse inattendue', () => {
  const list = P.rosterPlayers({ athletes: [
    { id: '1', displayName: 'Avec Portrait', headshot: { href: 'https://a.espncdn.com/i/headshots/soccer/players/full/217381.png' } },
    { id: '2', displayName: 'Adresse Bizarre', headshot: { href: 'https://a.espncdn.com.exemple.test/i/headshots/soccer/players/full/1.png' } },
    { id: '3', displayName: 'Sans Portrait' },
  ] });
  assert.deepEqual(list.map((p) => p.photo), ['https://a.espncdn.com/i/headshots/soccer/players/full/217381.png', null, null]);
});

test('photos : la plus récente gagne, à condition que le titre désigne ce joueur et lui seul', () => {
  const names = ['mason greenwood', 'greenwood'];
  for (const ok of ['Mason Greenwood 2026 (cropped).jpg', '2026 Mason Greenwood.png', 'Mason Greenwood en février 2026.jpg']) assert.equal(photos.titleIs(ok, names), true, ok);
  for (const no of ['Paris Saint-Germain - Olympique de Marseille, 8 février 2026 (41).jpg', 'Greenwood 2026.jpg', 'Mason Greenwood and Amine Gouiri 2026.jpg', 'Mason Greenwood vs Lens 2026.jpg', 'Mason Greenwood signing shirts for young supporters outside stadium.jpg']) assert.equal(photos.titleIs(no, names), false, no);
  const f = (file, year, w = 800, h = 1000) => [file, { file, year, w, h }];
  const c = { file: 'Vieux portrait.jpg', names };
  const old = f('Vieux portrait.jpg', 2021), fresh = f('Mason Greenwood 2026.jpg', 2026), match = f('PSG - OM, 8 février 2026 (41).jpg', 2026);
  assert.equal(photos.bestFile(c, new Map([old, match])).year, 2021, 'une vue de match n\'est jamais posée toute seule');
  assert.equal(photos.bestFile(c, new Map([old, match, fresh])).file, 'Mason Greenwood 2026.jpg');
  assert.equal(photos.bestFile({ file: null, names }, new Map([match])), null);
  assert.equal(photos.bestFile(c, new Map([old, f('Mason Greenwood 2026.jpg', 2026, 2000, 900)])).year, 2021, 'trop large pour un portrait');
});

test('photos : l\'administrateur choisit une photo libre et la recadre, l\'auteur suit', async () => {
  const dl = pid('Jeffrey de Lange'), dataUrl = 'data:image/jpeg;base64,' + AVATAR.toString('base64');
  assert.equal((await B('GET', `/admin/l1/players/${dl}/photo/candidates`)).status, 403);
  const list = await A('GET', `/admin/l1/players/${dl}/photo/candidates`);
  assert.equal(list.status, 200);
  const x = list.body.items.find((i) => i.file === 'De Lange 2023.jpg');
  assert.deepEqual(x, { file: 'De Lange 2023.jpg', year: 2023, author: 'Carlo Bruil Fotografie', license: 'CC BY 2.0' });
  assert.equal((await A('GET', '/admin/l1/photo-relay?file=https%3A%2F%2Fexemple.test%2Fa.jpg')).status, 404, 'le relais ne sert que les photos proposées');
  assert.equal((await A('PUT', `/admin/l1/players/${dl}/photo`, { photo: dataUrl, small: dataUrl, from: 'Inconnue.jpg' })).status, 400);
  const up = await A('PUT', `/admin/l1/players/${dl}/photo`, { photo: dataUrl, small: dataUrl, from: x.file });
  assert.deepEqual([up.body.photo.source, up.body.photo.author, up.body.photo.year], ['Wikimedia Commons', 'Carlo Bruil Fotografie', 2023]);
  run('UPDATE player_photos SET checked_at = NULL, algo = 1');
  const before = photos.map().get(dl).url;
  await photos.refreshTeam(OM);
  assert.equal(photos.map().get(dl).url, before, 'un choix fait à la main n\'est jamais remplacé');
  const cov = (await A('GET', '/admin/l1/photos')).body;
  assert.ok(cov.total >= 14 && cov.with >= 1 && cov.items.some((p) => !p.ph));
});

test('photos : un joueur sans photo, déjà cherché par l\'ancienne version, est repris sans attendre un mois', async () => {
  const id = pid('Amine Gouiri');
  run('DELETE FROM player_photos WHERE player_id = ?', id);
  run('INSERT INTO player_photos(player_id, checked_at) VALUES(?, ?)', id, new Date().toISOString());
  assert.ok((await photos.refreshTeam(OM)).checked >= 1);
  assert.equal((await photos.refreshTeam(OM)).checked, 0, 'une seule fois');
});
