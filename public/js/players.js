// Joueurs de Ligue 1 : annuaire, fiche « scout », effectif et état de forme d'un club.
import { glyph, S, api, h, badge, seg, tile, icon, empty, sheet, toast, fail, field, formDots, nth, dm } from './lib.js';
import { top } from './app.js';

const dec = (x, n = 1) => (x == null ? '–' : Number(x).toFixed(n).replace('.', ','));
const POS = { G: 'Gardien', D: 'Défenseur', M: 'Milieu', A: 'Attaquant' };
export const eur = (v) => (v == null ? '–' : v >= 1e6 ? `${dec(v / 1e6, v % 1e6 === 0 || v >= 1e7 ? 0 : 1)} M€` : v >= 1e3 ? `${Math.round(v / 1e3)} k€` : `${v} €`);
const flag = (code) => (code && /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '');
const tname = (id) => (S.teams.get(id) || { name: '?' }).name;
const tabbr = (id) => (S.teams.get(id) || { abbr: '?' }).abbr;
const dfr = (iso) => (iso ? dm(iso.length === 10 ? iso + 'T12:00:00Z' : iso) : '');
const dfull = (iso) => (iso ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso)) : '');
// Note Cliquebet : pastille colorée (estimation de l'app, jamais une note officielle)
const noteCls = (r) => (r == null ? 'na' : r >= 7.5 ? 'n4' : r >= 6.5 ? 'n3' : r >= 5.5 ? 'n2' : 'n1');
export const note = (r, big = false) => h('span.jr-note.' + noteCls(r) + (big ? '.big' : ''), { title: 'Note Cliquebet (estimation de l\'app)' }, r == null ? '–' : dec(r, 1));
const ST = { blesse: ['blessé', 'coral'], autre: ['absent', 'coral'], suspendu: ['suspendu', 'coral'], incertain: ['incertain', 'amber'], hors: ['hors groupe', ''], menace: ['menacé', 'amber'] };
const stIcon = (kind) => (ST[kind] ? ST[kind][0] : '');
const link = (id) => `#/joueurs/${id}`;
// Portrait du joueur dans une liste : sa photo (servie par notre domaine) ou, à défaut, ses initiales
const initials = (name) => String(name || '').split(/[\s-]+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
export const face = (p, size = 36, club = false) => {
  const ini = () => h('span.jr-ini', { style: { fontSize: `${Math.round(size * 0.36)}px` } }, initials(p.name));
  const img = p.ph ? h('img', { src: p.ph, alt: '', loading: 'lazy', decoding: 'async', width: size, height: size, onerror: (e) => e.target.replaceWith(ini()) }) : null;
  return h('span.jr-face', { style: { width: `${size}px`, height: `${size}px` } }, img || ini(), club && p.teamId ? h('span.jr-face-club', badge(p.teamId, Math.round(size * 0.44))) : null);
};

// --- Annuaire -----------------------------------------------------------------------------------------------------
const F = { q: '', team: 0, pos: '', sort: 'goals' };
const SORTS = [['goals', 'Buts'], ['assists', 'Passes décisives'], ['ga', 'Buts + passes'], ['rating', 'Note Cliquebet'], ['minutes', 'Minutes jouées'], ['value', 'Valeur marchande'], ['shots', 'Tirs'], ['saves', 'Arrêts'], ['cards', 'Cartons'], ['age', 'Les plus jeunes']];
const metric = (p, sort) => ({
  goals: [p.g, 'buts'], assists: [p.a, 'passes'], ga: [p.g + p.a, 'b + pd'], rating: [null, ''], minutes: [p.min, 'min'], value: [p.value ? eur(p.value) : '–', ''],
  shots: [p.sh, 'tirs'], saves: [p.sv, 'arrêts'], cards: [p.yc + (p.rc || 0), p.rc ? `dont ${p.rc} rouge${p.rc > 1 ? 's' : ''}` : 'jaunes'], age: [p.age == null ? '–' : p.age, 'ans'],
}[sort] || [p.g, 'buts']);
const rowOf = (p, i, sort) => {
  const [v, unit] = metric(p, sort);
  return h('a.li.jr-row', { href: link(p.id) },
    i != null ? h('b.num.jr-rk', i + 1) : null, p.ph ? face(p, 36, true) : h('span.jr-face.bare', { style: { width: '36px', height: '36px' } }, badge(p.teamId, 28)),
    h('div.grow', h('div.jr-name.ellip', p.name, p.st && p.st !== 'hors' && p.st !== 'menace' ? h('span.jr-st', { title: 'Indisponible' }, ' ' + stIcon(p.st)) : null),
      h('div.tiny.muted.ellip', [POS[p.pos], p.age ? `${p.age} ans` : null, p.apps ? `${p.apps} match${p.apps > 1 ? 's' : ''}` : 'pas encore joué', p.gone ? 'hors effectif' : null].filter(Boolean).join(' · '))),
    sort === 'rating' ? note(p.r) : h('div.jr-val', h('b.num', v), unit ? h('span', unit) : null));
};

async function directory() {
  const list = h('div.list.jr-list');
  const info = h('p.tiny.muted.mt-s');
  const more = h('button.btn.block.ghost.mt', { style: { display: 'none' } }, 'Afficher plus');
  const topsBox = h('div');
  let seq = 0, offset = 0, total = 0, timer = null;
  const load = async (reset) => {
    const my = ++seq;
    if (reset) offset = 0;
    const qs = new URLSearchParams({ sort: F.sort, offset: String(offset), limit: '40' });
    if (F.q) qs.set('q', F.q);
    if (F.team) qs.set('team', String(F.team));
    if (F.pos) qs.set('pos', F.pos);
    if (reset && !F.q && !F.team && !F.pos) qs.set('tops', '1');
    let d;
    try { d = await api(`/l1/players?${qs}`); } catch (e) { if (my === seq) list.replaceChildren(empty(null, 'Ça n\'a pas marché', e.message)); return; }
    if (my !== seq) return;
    total = d.total;
    const rows = d.items.map((p, i) => rowOf(p, offset + i, F.sort));
    if (reset) list.replaceChildren(...rows); else list.append(...rows);
    if (reset && !d.items.length) {
      list.replaceChildren(d.counts.players
        ? empty(null, 'Aucun joueur trouvé', 'Essaie un autre nom, ou retire un filtre.')
        : empty(null, 'Effectifs en cours de chargement', 'Les joueurs des 18 clubs arrivent avec la prochaine synchronisation.'));
    }
    offset += d.items.length;
    more.style.display = offset < total ? '' : 'none';
    info.textContent = d.counts.players ? `${total} joueur${total > 1 ? 's' : ''}${F.sort === 'rating' ? ` · note affichée à partir de ${d.threshold} minutes jouées` : ''}` : '';
    if (d.tops) topsBox.replaceChildren(tops(d.tops) || ''); else if (reset) topsBox.replaceChildren();
  };
  const sortSel = h('select.input', { 'aria-label': 'Trier par', onchange: (e) => { F.sort = e.target.value; load(true); } }, SORTS.map(([v, l]) => h('option', { value: v, selected: v === F.sort ? '' : null }, l)));
  const tops = (t) => {
    const card = (title, sort, items, val) => (items.length ? h('button.jr-top', { onclick: () => { F.sort = sort; sortSel.value = sort; load(true); list.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
      h('div.tiny.muted', title), items.map((p, i) => h('div.row.gap-s', h('b.num', i + 1), p.ph ? face(p, 22) : badge(p.teamId, 18), h('span.grow.ellip', p.name), h('b.num', val(p))))) : null);
    const cards = [card('Buteurs', 'goals', t.goals, (p) => p.g), card('Passeurs', 'assists', t.assists, (p) => p.a), card('Meilleures notes', 'rating', t.rating, (p) => dec(p.r, 1)), card('Valeurs', 'value', t.value, (p) => eur(p.value))].filter(Boolean);
    return cards.length ? h('div.jr-tops', cards) : null;
  };
  more.onclick = () => load(false);
  const teams = [...S.teams.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const node = h('div',
    top('Joueurs de Ligue 1', { back: true, right: S.me.isAdmin ? h('button.icon-btn', { 'aria-label': 'Administration des joueurs', onclick: adminSheet }, icon('gear', 22)) : null }),
    topsBox,
    h('input.input.mt', { type: 'search', placeholder: 'Chercher un joueur…', value: F.q, 'aria-label': 'Chercher un joueur', autocomplete: 'off', enterkeyhint: 'search',
      oninput: (e) => { F.q = e.target.value.trim(); clearTimeout(timer); timer = setTimeout(() => load(true), 220); } }),
    h('div.jr-filters.mt-s',
      h('select.input', { 'aria-label': 'Club', onchange: (e) => { F.team = Number(e.target.value) || 0; load(true); } }, h('option', { value: '' }, 'Tous les clubs'), teams.map((t) => h('option', { value: t.id, selected: t.id === F.team ? '' : null }, t.name))),
      sortSel),
    h('div.mt-s', seg([['', 'Tous'], ['G', 'Gard.'], ['D', 'Déf.'], ['M', 'Milieux'], ['A', 'Att.']], F.pos, (v) => { F.pos = v; node.querySelectorAll('.seg button').forEach((b, i) => b.classList.toggle('on', ['', 'G', 'D', 'M', 'A'][i] === v)); load(true); })),
    info, list, more,
    h('p.tiny.muted.mt', 'Statistiques calculées par l\'app à partir des feuilles de match de Ligue 1, mises à jour après chaque rencontre. La note Cliquebet est une estimation maison sur 10, pas une note officielle. ',
      h('a.jr-a', { href: '#/joueurs/credits' }, 'Crédits photos')));
  await load(true);
  return node;
}

// --- Graphiques (SVG maison) --------------------------------------------------------------------------------------
function curveChart(curve) {
  const n = curve.length, W = 340, H = 150, pad = 6;
  const x = (i) => (n === 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (n - 1));
  const bw = Math.max(4, Math.min(16, (W - 2 * pad) / n - 4));
  const yr = (r) => H - 8 - ((Math.max(4, Math.min(10, r)) - 4) / 6) * (H - 20);
  const maxC = Math.max(1, curve[n - 1].cum);
  const yc = (c) => H - 8 - (c / maxC) * (H - 20);
  const bars = curve.map((c, i) => `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${(H - (c.min / 90) * 46).toFixed(1)}" width="${bw.toFixed(1)}" height="${((c.min / 90) * 46).toFixed(1)}" rx="2" fill="var(--s3)"/>`).join('');
  const rated = curve.map((c, i) => (c.r == null ? null : [x(i), yr(c.r)])).filter(Boolean);
  const line = rated.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const step = curve.map((c, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yc(c.cum).toFixed(1)}`).join(' ');
  const dots = rated.map((p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6" fill="var(--volt)"/>`).join('');
  const six = yr(6).toFixed(1);
  return h('div.jr-chart', { role: 'img', 'aria-label': `Évolution match après match : minutes jouées, note Cliquebet et buts plus passes cumulés (${curve[n - 1].cum} au total)`,
    html: `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none">${bars}<line x1="0" x2="${W}" y1="${six}" y2="${six}" stroke="var(--line)" stroke-dasharray="3 4"/>` +
      `<path d="${step}" fill="none" stroke="var(--cyan)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
      `<path d="${line}" fill="none" stroke="var(--volt)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>${dots}</svg>` });
}
function valueChart(values) {
  const W = 340, H = 70, n = values.length;
  const min = Math.min(...values.map((v) => v.value)), max = Math.max(...values.map((v) => v.value));
  const x = (i) => 4 + (i * (W - 8)) / (n - 1), y = (v) => (max === min ? H / 2 : H - 8 - ((v - min) / (max - min)) * (H - 16));
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v.value).toFixed(1)}`).join(' ');
  return h('div.jr-chart', { role: 'img', 'aria-label': `Évolution de la valeur marchande : de ${eur(values[0].value)} à ${eur(values[n - 1].value)}`,
    html: `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="var(--gold)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>` });
}

// --- Fiche « scout » ----------------------------------------------------------------------------------------------
const events = (l) => [l.g ? Array.from({ length: Math.min(l.g, 4) }, () => glyph('goal', 13)) : null, l.a ? h('span.small.muted', `${l.a} pd`) : null, l.rc ? glyph('red') : l.yc ? glyph('yellow') : null, l.og ? h('span.small.muted', 'csc') : null];
const logRow = (l) => h('a.li.jr-log', { href: `#/match/${l.matchday}/${l.matchId}/compos` },
  h('span.jr-md', `J${l.matchday}`), badge(l.oppId, 24),
  h('div.grow', h('div.small.ellip', `${l.home ? 'vs' : 'à'} ${tname(l.oppId)} `, h('b', l.gf != null ? `${l.gf}-${l.ga}` : '')),
    h('div.tiny.muted.ellip', l.min ? [l.starter ? 'Titulaire' : `Entré${l.in ? ` ${l.in}'` : ''}`, `${l.min} min`, l.sh ? `${l.sh} tir${l.sh > 1 ? 's' : ''}${l.sot ? ` (${l.sot} cadré${l.sot > 1 ? 's' : ''})` : ''}` : null, l.sv ? `${l.sv} arrêt${l.sv > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ') : 'Sur le banc, pas entré')),
  l.min ? h('span.jr-ev', events(l)) : null, l.min ? note(l.r) : h('span.jr-note.na', '–'));

function statusBanner(st) {
  if (!st) return null;
  const tone = (ST[st.kind] || [])[1];
  return h('div.jr-status' + (tone ? '.' + tone : ''),
    h('div', h('b', st.label), st.reason ? ` · ${st.reason}` : ''),
    [st.since ? `depuis le ${dfr(st.since)}` : null, st.back || null, st.missed ? `${st.missed} match${st.missed > 1 ? 's' : ''} manqué${st.missed > 1 ? 's' : ''}` : null].filter(Boolean).length
      ? h('div.tiny', [st.since ? `Depuis le ${dfr(st.since)}` : null, st.back || null, st.missed ? `${st.missed} match${st.missed > 1 ? 's' : ''} manqué${st.missed > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ')) : null,
    h('div.tiny.jr-src', st.est ? 'Estimation de l\'app d\'après les feuilles de match — pas une information officielle.'
      : ['Source : ', st.url ? h('a', { href: st.url, target: '_blank', rel: 'noopener noreferrer' }, st.source) : st.source, st.at ? ` · relevé du ${dfr(st.at)}` : '']));
}

async function playerSheet(id, refresh) {
  const d = await api(`/l1/players/${id}`);
  const p = d.player, t = d.totals, gk = p.pos === 'G';
  const head = h('div.card.jr-head',
    h('div.jr-id', p.photo
      ? h('div.jr-photo', h('img', { src: p.photo.url, alt: `Portrait de ${p.name}`, width: 92, height: 112, decoding: 'async', onerror: (e) => e.target.parentNode.replaceWith(h('div.jr-num', p.num || '–')) }), p.num ? h('span.jr-photo-num', p.num) : null)
      : h('div.jr-num', p.num || '–'),
      h('div.grow', h('h2', p.name), h('div.muted.small', p.posLabel),
        p.teamId ? h('a.row.gap-s.mt-s.jr-club', { href: `#/equipe/${p.teamId}` }, badge(p.teamId, 22), h('span', tname(p.teamId)), p.gone ? h('span.chip', 'plus dans l\'effectif') : null) : null)),
    h('div.row.gap-s.wrap.mt', [
      p.age != null ? h('span.chip', `${p.age} ans`) : null,
      p.height ? h('span.chip', `${dec(p.height / 100, 2)} m`) : null,
      p.weight ? h('span.chip', `${p.weight} kg`) : null,
      p.nation ? h('span.chip', `${flag(p.nationCode)} ${p.nation}`.trim()) : null,
      p.regular ? h('span.chip.volt', 'Titulaire habituel') : null,
    ]),
    p.born ? h('div.tiny.muted.mt-s', `Né le ${dfull(p.born)}${p.birthPlace ? ` à ${p.birthPlace}` : ''}`) : null,
    p.photo ? photoCredit(p.photo) : null,
    S.me.isAdmin ? h('button.btn.sm.line.mt-s', { onclick: () => photoSheet(p, refresh) }, p.photo ? 'Changer la photo' : 'Ajouter une photo') : null);
  const delta = p.value && p.valuePrev && p.value !== p.valuePrev ? p.value - p.valuePrev : 0;
  const value = h('div.card.jr-value',
    h('div.row.between', h('div', h('div.tiny.muted', 'Valeur marchande'), h('b.num.jr-eur', p.value ? eur(p.value) : 'Non renseignée')),
      delta ? h('span.chip.' + (delta > 0 ? 'volt' : 'coral'), `${delta > 0 ? '▲' : '▼'} ${eur(Math.abs(delta))}`) : null),
    d.values.length >= 2 ? valueChart(d.values) : null,
    p.value ? h('div.tiny.muted.mt-s', 'Valeur : ', p.valueUrl ? h('a.jr-a', { href: p.valueUrl, target: '_blank', rel: 'noopener noreferrer' }, p.valueSource || 'source') : (p.valueSource || 'source'),
      p.valueAt ? ` · relevé du ${dfull(p.valueAt)}` : '', p.valuePrev && delta ? ` · précédente : ${eur(p.valuePrev)}` : '', d.values.length < 2 ? ' · la courbe se construit au fil des relevés' : '')
      : h('div.tiny.muted.mt-s', 'Aucune valeur fiable rapprochée pour ce joueur : l\'app préfère ne rien afficher plutôt que deviner.'),
    S.me.isAdmin ? h('button.btn.sm.line.mt-s', { onclick: () => editSheet(d, refresh) }, 'Modifier valeur et statut') : null);

  if (!t.apps) {
    return h('div', top(p.name, { back: true }), head, statusBanner(d.status), value,
      empty(null, t.sheets ? 'Convoqué, pas encore entré en jeu' : 'Pas encore de minute en Ligue 1', t.sheets ? `Sur la feuille de match ${t.sheets} fois cette saison. Sa fiche se remplira dès sa première entrée en jeu.` : 'Sa fiche se remplira dès son premier match de la saison : stats, note, courbe et profil se mettent à jour après chaque rencontre.'),
      d.log.length ? [h('div.sect', h('h2', 'Feuilles de match')), h('div.list', d.log.map(logRow))] : null);
  }

  const season = [
    h('div.tiles', tile(t.apps, `match${t.apps > 1 ? 's' : ''} (${t.starts} titu.)`), tile(t.minutes, 'minutes'), h('div.tile', note(d.eligible ? t.rating : t.rating, true), h('span', 'note Cliquebet'))),
    gk ? h('div.tiles.four.mt-s', tile(t.saves, 'arrêts'), tile(t.conceded, 'buts encaissés'), tile(t.cleanSheets, 'sans encaisser'), tile(t.svp != null ? t.svp + ' %' : '–', 'tirs arrêtés'))
      : h('div.tiles.four.mt-s', tile(t.goals, 'buts', t.goals ? 'volt' : ''), tile(t.assists, 'passes déc.'), tile(t.shots, 'tirs'), tile(t.sot, 'cadrés')),
    h('div.tiles.four.mt-s', tile(t.yc, 'jaunes'), tile(t.rc, 'rouges'), tile(t.foulsC, 'fautes'), gk ? tile(dec(t.gc90, 2), 'encaissés / 90') : tile(t.foulsS, 'fautes subies')),
  ];
  const per90 = d.ranks.length && (d.eligible || t.minutes >= 180) ? h('div.card', d.ranks.map((r) => h('div.jr-rank',
    h('div.row.between', h('span.small', r.label), h('span', h('b.num', `${dec(r.value, r.n)}${r.unit ? ' %' : ''}`), r.rank ? h('span.tiny.muted', ` ${nth(r.rank)}/${r.of}`) : null)),
    r.pct != null ? h('div.jr-bar', { title: `Mieux que ${r.pct} % des ${d.posPlural}` }, h('i', { style: { width: Math.max(3, r.pct) + '%' }, class: r.pct >= 75 ? 'hi' : r.pct <= 25 ? 'lo' : '' })) : null)),
    h('p.tiny.muted.mt-s', d.eligible ? `Barre : position parmi les ${d.poolSize} ${d.posPlural} de Ligue 1 ayant joué au moins ${d.threshold} minutes (pleine = meilleur).${d.ranks.some((r) => r.low) ? ' Fautes, cartons et buts encaissés : moins il y en a, mieux il est classé.' : ''}`
      : `Classement par poste à partir de ${d.threshold} minutes jouées (il en a ${t.minutes}).`)) : null;
  const form = d.form.length ? h('div.card', h('div.jr-form', d.form.map((l) => h('a', { href: `#/match/${l.matchday}/${l.matchId}/compos`, 'aria-label': `J${l.matchday} ${l.home ? 'contre' : 'à'} ${tname(l.oppId)} : note ${dec(l.r, 1)}` },
    badge(l.oppId, 22), note(l.r), h('span.tiny.muted', `${l.min}'`), h('span.jr-ev', events(l) || ' ')))),
    h('p.tiny.muted.mt-s', 'Du plus ancien au plus récent. Note sur 10, minutes jouées, faits de match.')) : null;
  const curve = d.curve.length >= 2 ? h('div.card', curveChart(d.curve),
    h('div.row.between.tiny.muted', h('span', `J${d.curve[0].md}`), h('span', `J${d.curve[d.curve.length - 1].md}`)),
    h('div.legend.jr-legend', h('span', h('i', { style: { background: 'var(--volt)' } }), 'Note (4 à 10, pointillé = 6)'), h('span', h('i', { style: { background: 'var(--cyan)' } }), `Buts + passes cumulés (${d.curve[d.curve.length - 1].cum})`), h('span', h('i', { style: { background: 'var(--s3)' } }), 'Minutes'))) : null;
  const sideTile = (label, s) => h('div.tile', h('b', s.apps ? dec(s.rating, 1) : '–'), h('span', label), h('span', s.apps ? (gk ? `${s.apps} m · ${s.conceded} encaissés · ${s.saves} arrêts` : `${s.apps} m · ${s.goals} b · ${s.assists} pd`) : 'pas joué'));
  const scoutList = (title, cls, items) => (items.length ? h('div.jr-scout.' + cls, h('div.tiny', title), h('ul', items.map((x) => h('li', x)))) : null);
  const sc = d.scout;

  return h('div',
    top(p.name, { back: true }),
    head, statusBanner(d.status), value,
    h('div.sect', h('h2', 'Saison de Ligue 1'), h('span.small.muted', `${t.apps}/${d.teamPlayed || t.apps} matchs`)), season,
    per90 ? [h('div.sect', h('h2', gk ? 'Sur sa ligne, par 90 minutes' : 'Par 90 minutes, face à son poste')), per90] : null,
    form ? [h('div.sect', h('h2', 'Forme, 5 derniers matchs')), form] : null,
    curve ? [h('div.sect', h('h2', 'Sa saison match après match')), curve] : null,
    h('div.sect', h('h2', 'Domicile / extérieur')),
    h('div.tiles', { style: { gridTemplateColumns: '1fr 1fr' } }, sideTile('note à domicile', d.split.home), sideTile('note à l\'extérieur', d.split.away)),
    sc.plus.length || sc.minus.length || sc.watch.length ? [h('div.sect', h('h2', 'Profil scout')),
      h('div.card', scoutList('Points forts', 'plus', sc.plus), scoutList('Points faibles', 'minus', sc.minus), scoutList('À surveiller', 'watch', sc.watch),
        h('p.tiny.muted.mt-s', 'Profil rédigé par l\'app à partir de règles simples sur ses statistiques : un repère, pas un avis d\'expert.'))] : null,
    d.similar.length ? [h('div.sect', h('h2', 'Profils comparables')), h('div.list', d.similar.map((o) => h('a.li.jr-row', { href: link(o.id) }, badge(o.teamId, 28),
      h('div.grow', h('div.jr-name.ellip', o.name), h('div.tiny.muted.ellip', `${o.near >= 70 ? 'Profil très proche' : o.near >= 50 ? 'Profil proche' : 'Le plus proche'} · ${o.min} min · ${o.pos === 'G' ? `${o.sv} arrêts` : `${o.g} b · ${o.a} pd`}`)), note(o.r))))] : null,
    h('div.sect', h('h2', 'Journal des matchs'), h('span.small.muted', `${d.log.length} feuille${d.log.length > 1 ? 's' : ''}`)), h('div.list', d.log.map(logRow)),
    h('p.tiny.muted.mt', 'Note Cliquebet : estimation de l\'app sur 10 (base 6, puis buts, passes décisives, tirs cadrés, fautes, cartons, résultat, arrêts et buts encaissés selon le poste). Ce n\'est pas une note officielle. Le flux ne fournit ni passes, ni duels, ni xG par joueur, ni pied fort.'));
}

// --- Administration (valeurs, statuts, import) --------------------------------------------------------------------
// Mention obligatoire des licences libres : auteur, licence, lien vers la page d'origine
function photoCredit(ph) {
  const ext = (href, label) => h('a.jr-a', { href, target: '_blank', rel: 'noopener noreferrer' }, label);
  if (ph.source !== 'Wikimedia Commons') return h('div.tiny.muted.mt-s', `Photo : ${ph.source === 'ESPN' ? 'ESPN' : 'choisie par l\'administrateur de l\'app'}`);
  return h('div.tiny.muted.mt-s', 'Photo : ', ph.author || 'auteur inconnu', ' · ', ph.licenseUrl ? ext(ph.licenseUrl, ph.license) : ph.license, ' · ', ph.page ? ext(ph.page, 'Wikimedia Commons') : 'Wikimedia Commons', ph.year ? ` · ${ph.year}` : '');
}
// Réduit l'image dans le navigateur (aucune métadonnée ne part) : une grande pour la fiche, une petite pour les listes
async function shrink(file, max) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.84);
}
// Choisir une photo libre : la grille, puis on touche le visage pour cadrer
const relay = (file, large) => `/api/admin/l1/photo-relay?file=${encodeURIComponent(file)}${large ? '&large=1' : ''}`;
function pickSheet(p, refresh) {
  sheet(`Photos libres de ${p.name}`, (close) => {
    const box = h('div', h('p.small.muted', 'Recherche dans Wikimedia Commons…'));
    const grid = (items) => box.replaceChildren(items.length ? h('p.small.muted', 'Les plus récentes d\'abord. Vérifie que c\'est bien lui avant de choisir.') : h('p.muted', 'Aucune photo libre de ce joueur pour l\'instant.'),
      h('div.pick-grid', items.map((x) => h('button', { type: 'button', onclick: () => crop(x, items), 'aria-label': `Photo de ${x.year || 'date inconnue'}, ${x.author}` }, h('img', { src: relay(x.file), alt: '', loading: 'lazy', decoding: 'async' }), h('span', x.year || 'Sans date')))));
    const crop = (x, items) => {
      const img = h('img', { src: relay(x.file, true), alt: `Photo de ${p.name}`, draggable: false }), frame = h('i.crop-frame', { hidden: true });
      const view = h('div.crop', img, frame), zoom = h('input', { type: 'range', min: 8, max: 100, value: 34, 'aria-label': 'Taille du cadre' });
      const save = h('button.btn.block.mt', { type: 'button', disabled: true }, 'Utiliser cette photo');
      let cx = 0.5, cy = 0.35, set = false;
      // Cadre au format portrait 4:5, en pixels de l'image d'origine
      const rect = () => { const W = img.naturalWidth, H = img.naturalHeight, hh = Math.min(H, W * 1.25) * (zoom.value / 100), ww = hh * 0.8; return { x: Math.max(0, Math.min(W - ww, cx * W - ww / 2)), y: Math.max(0, Math.min(H - hh, cy * H - hh / 2)), w: ww, h: hh }; };
      const paint = () => { if (!img.naturalWidth) return; const r = rect(), W = img.naturalWidth, H = img.naturalHeight; Object.assign(frame.style, { left: `${(r.x / W) * 100}%`, top: `${(r.y / H) * 100}%`, width: `${(r.w / W) * 100}%`, height: `${(r.h / H) * 100}%` }); frame.hidden = !set; save.disabled = !set; };
      const aim = (e) => { const b = img.getBoundingClientRect(); cx = (e.clientX - b.left) / b.width; cy = (e.clientY - b.top) / b.height; set = true; paint(); };
      let down = false;
      view.addEventListener('pointerdown', (e) => { down = true; try { view.setPointerCapture(e.pointerId); } catch { /* pointeur relâché */ } aim(e); });
      view.addEventListener('pointermove', (e) => { if (down) aim(e); }); for (const k of ['pointerup', 'pointercancel']) view.addEventListener(k, () => { down = false; });
      zoom.addEventListener('input', paint); img.addEventListener('load', paint); img.addEventListener('error', () => toast('Image indisponible pour le moment.'));
      save.onclick = async () => {
        save.disabled = true;
        const r = rect(), out = (hh, q) => { const c = document.createElement('canvas'); c.height = hh; c.width = Math.round(hh * 0.8); c.getContext('2d').drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); };
        try { await api(`/admin/l1/players/${p.id}/photo`, { method: 'PUT', body: { photo: out(480, 0.84), small: out(160, 0.82), from: x.file } }); close(); toast('Photo enregistrée', 'ok'); refresh(); } catch (e) { fail(e); save.disabled = false; }
      };
      box.replaceChildren(h('p.small.muted', 'Touche son visage, puis règle la taille du cadre.'), view, h('label.crop-zoom', h('span.small', 'Taille du cadre'), zoom), save, h('button.btn.block.bare', { type: 'button', onclick: () => grid(items) }, 'Voir les autres photos'), h('p.tiny.muted', `${x.author}, ${x.license}`));
    };
    api(`/admin/l1/players/${p.id}/photo/candidates`).then((r) => grid(r.items)).catch((e) => box.replaceChildren(h('p.muted', e.message)));
    return [box];
  });
}
// Couverture des photos : qui n'en a pas, ou seulement une ancienne
async function coveragePage(refresh) {
  const d = await api('/admin/l1/photos');
  return h('div', top('Photos des joueurs', { back: true }),
    h('div.trio', h('div', h('b', `${d.with}/${d.total}`), h('span', 'avec photo')), h('div', h('b', d.fresh), h('span', `depuis ${d.year}`)), h('div', h('b', d.total - d.with), h('span', 'sans photo'))),
    h('p.small.muted', 'Les joueurs les plus utilisés d\'abord. Touche un nom pour choisir parmi ses photos libres.'),
    h('div.list.plain.mt', d.items.slice(0, 200).map((p) => h('button.li', { type: 'button', onclick: () => pickSheet(p, refresh) }, face(p, 40), h('div.grow', h('b', p.name), h('div.small.muted', `${tname(p.teamId)}, ${p.ph ? (p.year ? `photo de ${p.year}` : 'photo sans date') : 'sans photo'}`)), h('span.small.muted', 'Choisir')))));
}
function photoSheet(p, refresh) {
  sheet(`Photo de ${p.name}`, (close) => {
    const done = (msg) => { close(); toast(msg, 'ok'); refresh(); };
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Choisir une photo du joueur', onchange: async () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      try {
        await api(`/admin/l1/players/${p.id}/photo`, { method: 'PUT', body: { photo: await shrink(f, 480), small: await shrink(f, 160) } });
        done('Photo enregistrée');
      } catch (err) { if (err && err.status !== undefined) fail(err); else toast('Cette image ne peut pas être lue. Essaie une photo JPEG ou PNG.'); }
    } });
    return [
      h('p.small.muted', 'N\'envoie qu\'une photo que tu as le droit d\'utiliser : la tienne, une photo sous licence libre ou fournie par le club. Les photos d\'agences et de sites officiels sont protégées.'),
      file,
      h('button.btn.block.mt', { onclick: () => { close(); pickSheet(p, refresh); } }, 'Choisir parmi les photos libres'),
      h('button.btn.block.ghost.mt-s', { onclick: () => file.click() }, 'Envoyer ma photo'),
      p.photo ? h('button.btn.block.line.mt-s', { onclick: async () => { try { await api(`/admin/l1/players/${p.id}/photo`, { method: 'DELETE' }); done('Photo retirée'); } catch (e) { fail(e); } } }, 'Retirer la photo') : null,
      h('button.btn.block.ghost.mt-s', { onclick: async (e) => {
        e.target.disabled = true;
        try { const r = await api(`/admin/l1/players/${p.id}/photo/search`, { method: 'POST' }); if (r.photo) done('Photo libre trouvée'); else toast('Aucune photo libre trouvée pour ce joueur.'); } catch (err) { fail(err); }
        e.target.disabled = false;
      } }, 'Relancer la recherche automatique'),
    ];
  });
}
async function creditsPage() {
  const d = await api('/l1/photo-credits');
  const ext = (href, label) => (href ? h('a.jr-a', { href, target: '_blank', rel: 'noopener noreferrer' }, label) : label);
  return h('div',
    top('Crédits photos', { back: true }),
    h('p.small.muted', 'Les portraits des joueurs viennent de Wikimedia Commons : des photos sous licence libre, que l\'app affiche réduites et recadrées, avec le nom de leur auteur. Un joueur sans photo libre garde ses initiales.'),
    d.items.length ? h('div.list.mt', d.items.map((x) => h('div.li.jr-row',
      h('a', { href: link(x.id), 'aria-label': x.name }, face(x, 34)),
      h('div.grow', h('a.jr-name.ellip', { href: link(x.id), style: { color: 'inherit', display: 'block' } }, x.name),
        h('div.tiny.muted', x.source === 'Wikimedia Commons' ? [x.author || 'auteur inconnu', ' · ', ext(x.licenseUrl, x.license || 'licence libre'), ' · ', ext(x.page, 'source')] : (x.source === 'ESPN' ? 'ESPN' : 'Choisie par l\'administrateur'))))))
      : empty(null, 'Pas encore de photo', d.on ? 'Elles arrivent au fil des synchronisations.' : 'Les photos de joueurs sont désactivées sur ce serveur.'));
}
function editSheet(d, refresh) {
  const p = d.player, st = d.status && !d.status.est && d.status.source === 'Saisie manuelle' ? d.status : null;
  sheet(`${p.name} — admin`, (close) => {
    const val = h('input.input', { type: 'text', inputmode: 'decimal', placeholder: 'ex. 4500000 ou 4,5 M', value: p.value || '' });
    const kind = h('select.input', [['', 'Aucun (disponible)'], ['blesse', 'Blessé'], ['suspendu', 'Suspendu'], ['incertain', 'Incertain'], ['autre', 'Absent (autre raison)']].map(([v, l]) => h('option', { value: v, selected: st && st.kind === v ? '' : null }, l)));
    const reason = h('input.input', { type: 'text', maxlength: 80, placeholder: 'ex. Entorse de la cheville', value: (st && st.reason) || '' });
    const until = h('input.input', { type: 'date', value: (st && st.until) || '' });
    const amount = (s) => { const x = String(s).trim().replace(/\s/g, '').replace(',', '.').toLowerCase(); if (!x) return ''; const m = /^([\d.]+)(m|k)?€?$/.exec(x); return m ? Math.round(Number(m[1]) * (m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1)) : NaN; };
    return [
      field('Valeur marchande (euros)', val, 'Vide = « non renseignée ». Enregistrée comme « Saisie manuelle » à la date du jour.'),
      field('Disponibilité', kind), field('Motif', reason), field('Retour estimé', until, 'Laisse vide si inconnu.'),
      h('button.btn.block', { onclick: async () => {
        const v = amount(val.value);
        if (Number.isNaN(v)) return toast('Valeur illisible.', 'err');
        try {
          if (String(v) !== String(p.value || '')) await api(`/admin/l1/players/${p.id}/value`, { method: 'PUT', body: { value: v } });
          await api(`/admin/l1/players/${p.id}/status`, { method: 'PUT', body: { kind: kind.value || null, reason: reason.value, until: until.value || null } });
          close(); toast('Fiche mise à jour'); refresh();
        } catch (e) { fail(e); }
      } }, 'Enregistrer'),
    ];
  });
}
async function adminSheet() {
  let o = null;
  try { o = await api('/admin/l1/overview'); } catch (e) { return fail(e); }
  sheet('Administration des joueurs', (close) => {
    const ta = h('textarea.input', { rows: 6, placeholder: 'nom;club;valeur\nAmine Gouiri;Marseille;30 M\nRobin Risser;Lens;8000000' });
    const out = h('p.small.muted');
    const act = (label, what) => h('button.btn.sm.line.grow', { onclick: async (e) => {
      e.target.disabled = true;
      try { const r = await api('/admin/l1/refresh', { method: 'POST', body: { what } }); toast(r.started ? 'Recherche lancée, compte une vingtaine de minutes. Tu peux fermer l\'app.' : what === 'rosters' ? `${r.players} joueurs dans ${r.clubs} effectifs` : `${r.matches} matchs rattrapés, ${r.left} restants`); } catch (err) { fail(err); }
      e.target.disabled = false;
    } }, label);
    return [
      h('div.tiles', tile(o.players, 'joueurs'), tile(o.lines, 'lignes de match'), tile(o.valued, 'valeurs')),
      h('p.tiny.muted.mt-s', `${o.matches} matchs avec feuille · ${o.pending} en retard · ${o.statuses} statuts · fournisseur de valeurs : ${o.provider || 'désactivé (saisie et import manuels)'}`),
      h('div.row.gap.mt', act('Recharger les effectifs', 'rosters'), act('Rattraper les matchs', 'backfill')),
      h('p.tiny.muted.mt', o.photosOn ? `${o.photos} joueur${o.photos > 1 ? 's' : ''} avec photo (Wikimedia Commons, licences libres). La recherche avance toute seule, un club à la fois.` : 'Photos de joueurs désactivées (PLAYER_PHOTOS=off).'),
      o.photosOn ? h('div.row.gap.mt-s', act('Chercher les photos', 'photos'), h('a.btn.sm.grow', { href: '#/joueurs/photos', onclick: close }, 'Voir et choisir')) : null,
      h('div.mt', field('Importer des valeurs marchandes', ta, 'Une ligne par joueur : nom;club;valeur. Un nom ambigu ou inconnu est laissé de côté, jamais deviné.')),
      out,
      h('button.btn.block', { onclick: async () => {
        try {
          const r = await api('/admin/l1/values/import', { method: 'POST', body: { text: ta.value } });
          out.textContent = `${r.updated} valeur${r.updated > 1 ? 's' : ''} enregistrée${r.updated > 1 ? 's' : ''}${r.unmatched.length ? ` · non rapprochés : ${r.unmatched.slice(0, 12).join(', ')}` : ''}`;
          if (r.updated && !r.unmatched.length) { close(); toast(out.textContent); }
        } catch (e) { fail(e); }
      } }, 'Importer'),
    ];
  });
}

export async function playersPage({ args, refresh }) {
  if (args[0] === 'credits') return creditsPage();
  if (args[0] === 'photos' && S.me.isAdmin) return coveragePage(refresh);
  return args[0] && Number(args[0]) ? playerSheet(Number(args[0]), refresh) : directory();
}

// --- Blocs réutilisables : état de forme et effectif d'un club -----------------------------------------------------
const later = (build, fallback = null) => { // bloc rempli quand les données arrivent, sans bloquer la page qui l'accueille
  const box = h('div');
  build().then((n) => { if (n) box.replaceChildren(...[].concat(n).flat(Infinity).filter(Boolean)); }).catch(() => { if (fallback) box.replaceChildren(fallback); });
  return box;
};
const absRow = (x) => h('a.jr-abs', { href: link(x.id) },
  h('span.jr-absn', x.name, x.regular ? h('span.jr-reg', { title: 'Titulaire habituel' }, ' •') : null),
  h('span.tiny.muted', [x.reason, x.back, x.missed ? `${x.missed} match${x.missed > 1 ? 's' : ''} manqué${x.missed > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ') || POS[x.pos]),
  x.est ? h('span.jr-est', 'estimation') : null);
function statusCard(s, { title = true, compact = false } = {}) {
  const group = (label, items) => (items.length ? h('div.jr-grp', h('div.tiny.jr-gt', `${label} (${items.length})`), items.slice(0, compact ? 6 : 30).map(absRow), compact && items.length > 6 ? h('div.tiny.muted', `+ ${items.length - 6} autre${items.length - 6 > 1 ? 's' : ''}`) : null) : null);
  const none = !s.injured.length && !s.suspended.length && !s.doubtful.length && !s.out.length && !s.threat.length;
  return h('div.card.jr-state',
    title ? h('div.row.gap-s', badge(s.teamId, 24), h('b.grow.ellip', tname(s.teamId)), s.form.length ? formDots(s.form) : null) : (s.form.length ? h('div.row.between', h('span.small.muted', 'Forme récente'), formDots(s.form)) : null),
    h('div.jr-sum' + (s.counts.absent ? '' : '.ok'), s.known ? s.summary : 'Pas encore de données sur ce club'),
    group('Blessés et absents', s.injured), group('Suspendus', s.suspended), group('Incertains', s.doubtful),
    group('Hors groupe au dernier match', s.out), group('Sous la menace d\'une suspension', s.threat),
    s.known ? h('p.tiny.muted.mt-s', (s.official ? `Blessures et suspensions : ${s.sources.join(', ')}${s.updatedAt ? `, relevé du ${dfr(s.updatedAt)}` : ''}. ` : 'Aucune source officielle connectée pour ce club : blessures non renseignées. ')
      + (none ? '' : '« Estimation » : déduit par l\'app des feuilles de match (rouge au dernier match, 3 jaunes en 10 matchs, absence de la feuille), pas une décision officielle. • titulaire habituel.')) : null);
}
/** « État de forme » d'un club : blessés, suspendus, incertains, hors groupe, joueurs sous la menace. */
export const squadStatus = (teamId, opts) => later(async () => statusCard(await api(`/l1/teams/${teamId}/status`), opts));
/** Section « Infirmerie et absents » d'un match : l'état de forme des deux équipes. */
export const matchAbsences = (homeId, awayId) => later(async () => {
  const [a, b] = await Promise.all([api(`/l1/teams/${homeId}/status`), api(`/l1/teams/${awayId}/status`)]);
  if (!a.known && !b.known) return null;
  return [h('div.sect', h('h2', 'Infirmerie et absents')), statusCard(a, { compact: true }), statusCard(b, { compact: true })];
});
/** Effectif d'un club, par poste, chaque joueur menant à sa fiche. */
export const squadList = (teamId) => later(async () => {
  const s = await api(`/l1/teams/${teamId}/squad`);
  if (!s.count) return null;
  const row = (p) => h('a.li.jr-row', { href: link(p.id) }, h('b.num.jr-rk', p.num || '–'), face(p, 34),
    h('div.grow', h('div.jr-name.ellip', p.name, p.status && p.status.kind !== 'hors' ? h('span.jr-st', { title: p.status.label }, ' ' + stIcon(p.status.kind)) : null),
      h('div.tiny.muted.ellip', [p.age ? `${p.age} ans` : null, p.apps ? `${p.apps} m · ${p.min} min` : 'pas encore joué', p.pos === 'G' ? (p.apps ? `${p.sv} arrêts` : null) : (p.g || p.a ? `${p.g} b · ${p.a} pd` : null), p.value ? eur(p.value) : null].filter(Boolean).join(' · '))),
    p.apps ? note(p.r) : null);
  const grp = (label, items) => (items.length ? [h('div.tiny.muted.jr-pos', `${label} (${items.length})`), h('div.list', items.map(row))] : null);
  return [
    h('div.sect', h('h2', 'Effectif'), h('a', { href: '#/joueurs' }, 'Tous les joueurs')),
    h('div.tiles', tile(s.count, 'joueurs'), tile(s.avgAge != null ? dec(s.avgAge, 1) : '–', 'ans de moyenne'), tile(s.value ? eur(s.value) : '–', s.value ? `valeur (${s.valued} joueurs)` : 'valeur non renseignée')),
    grp('Gardiens', s.G), grp('Défenseurs', s.D), grp('Milieux', s.M), grp('Attaquants', s.A),
  ];
});

// Compositions d'un match : le nom d'un joueur mène à sa fiche dès que la feuille de match est enregistrée
const sheets = new Map();
function matchSheet(matchId) {
  const c = sheets.get(matchId);
  if (c && (c.full || Date.now() - c.at < 60000)) return c.p;
  const p = api(`/l1/match/${matchId}/players`).then((d) => { const m = new Map(); for (const x of d.players) { if (x.num) m.set(`${x.side}:${x.num}`, x.id); m.set(`${x.side}:${x.name}`, x.id); } sheets.get(matchId).full = m.size > 0; return m; }).catch(() => new Map());
  sheets.set(matchId, { p, at: Date.now(), full: false });
  return p;
}
export function playerName(matchId, side, p) {
  const a = h('a.jr-pl', p.name);
  matchSheet(matchId).then((m) => { const id = m.get(`${side}:${p.name}`) || (p.num ? m.get(`${side}:${p.num}`) : null); if (id) a.href = link(id); });
  return a;
}
