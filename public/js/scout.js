// Scout : le poste d'observation de la Ligue 1. Ton club de cœur d'abord (ou le championnat si tu n'en as pas),
// les palettes tactiques des 18 clubs, les chiffres de la saison, et le scout IA pour poser tes questions.
import { dayLabel, S, api, h, badge, icon, seg, tile, formDots, nth, hhmm, team, toast } from './lib.js';
import { appHead } from './app.js';
import { face, note, eur } from './players.js';
import { shareBoard } from './share.js';

const dec = (x, n = 1) => (x == null ? '–' : Number(x).toFixed(n).replace('.', ','));
const tname = (id) => team(id).name;
const ST = { blesse: ['+', 'blessé'], suspendu: ['!', 'suspendu'], incertain: ['?', 'incertain'], autre: ['–', 'absent'] };

// --- Palette tactique ---------------------------------------------------------------------------------------------
// Tracé du terrain (vue de dessus, but adverse en haut).
const LINES = '<svg viewBox="0 0 68 88" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width=".35">'
  + '<rect x="2" y="2" width="64" height="84"/><path d="M2 44h64"/><circle cx="34" cy="44" r="7.6"/>'
  + '<rect x="17" y="2" width="34" height="13.5"/><rect x="26" y="2" width="16" height="5"/><path d="M27.5 15.5a8 8 0 0 0 13 0"/>'
  + '<rect x="17" y="72.5" width="34" height="13.5"/><rect x="26" y="81" width="16" height="5"/><path d="M27.5 72.5a8 8 0 0 1 13 0"/>'
  + '</g><circle cx="34" cy="44" r=".7" fill="currentColor"/></svg>';
const moved = new Map(); // pions déplacés à la main, gardés le temps de la session : « club|vue » -> { joueur -> [x, y] }
const view = { team: 0, mode: 'last' };

function pitch(d, mode, onchange) {
  const b = d[mode], key = `${d.teamId}|${mode}`;
  const mine = moved.get(key) || {};
  const field = h('div.pitch', { role: 'group', 'aria-label': `Palette tactique ${tname(d.teamId)}, système ${b.formation}` }, h('div.pitch-lines', { html: LINES }));
  const club = team(d.teamId).color || '#888';
  const light = /^#[0-9a-f]{6}$/i.test(club) && (() => { const n = parseInt(club.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.6; })(); // maillot clair : numéro foncé
  for (const p of b.players) {
    const [x, y] = mine[p.id] || [p.x, p.y];
    let drag = null, wasDragged = false;
    const st = p.st && ST[p.st];
    const tk = h('button.tk' + (p.left ? '.gone' : '') + (light ? '.light' : ''), {
      type: 'button', style: { left: `${x}%`, top: `${y}%` },
      'aria-label': [p.full, p.role, st ? st[1] : null, p.left ? 'plus au club' : null].filter(Boolean).join(', '),
      onpointerdown: (e) => { drag = { x: e.clientX, y: e.clientY, on: false }; wasDragged = false; try { tk.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ } },
      onpointermove: (e) => {
        if (!drag) return;
        if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
        drag.on = true; wasDragged = true; tk.classList.add('drag');
        const r = field.getBoundingClientRect();
        const nx = Math.max(6, Math.min(94, ((e.clientX - r.left) / r.width) * 100)), ny = Math.max(5, Math.min(95, ((e.clientY - r.top) / r.height) * 100));
        tk.style.left = `${nx}%`; tk.style.top = `${ny}%`;
        drag.pos = [Math.round(nx * 10) / 10, Math.round(ny * 10) / 10];
      },
      onpointerup: () => { if (drag && drag.on && drag.pos) { const m = moved.get(key) || {}; m[p.id] = drag.pos; moved.set(key, m); onchange(); } tk.classList.remove('drag'); drag = null; },
      onpointercancel: () => { tk.classList.remove('drag'); drag = null; },
      onclick: (e) => { if (wasDragged) { e.preventDefault(); wasDragged = false; return; } location.hash = `#/joueurs/${p.id}`; },
    },
    h('span.tk-face', p.ph ? h('img', { src: p.ph, alt: '', width: 40, height: 40, draggable: false, decoding: 'async', onerror: (e) => e.target.replaceWith(h('b', p.num || '–')) }) : h('b', p.num || '–'),
      st ? h('i.tk-st', { title: st[1] }, st[0]) : null),
    h('span.tk-name', p.name));
    tk.style.setProperty('--club', club);
    field.append(tk);
  }
  return field;
}

/** Bloc complet d'un club : choix de la vue, terrain, légende, partage. */
export function boardBlock(teamId, { title = false } = {}) {
  const box = h('div.board');
  let d = null, mode = view.mode;
  const paint = () => {
    if (!d || !d.last) { box.replaceChildren(h('div.card', h('p.small.muted', 'Pas encore de feuille de match pour ce club : la palette arrive après son premier match de la saison.'))); return; }
    if (!d[mode]) mode = 'last';
    const b = d[mode], key = `${d.teamId}|${mode}`;
    const touched = () => !!moved.get(key) && Object.keys(moved.get(key)).length > 0;
    const reset = h('button.btn.sm.line', { type: 'button', hidden: !touched(), onclick: () => { moved.delete(key); paint(); } }, 'Replacer');
    const field = pitch(d, mode, () => { reset.hidden = false; });
    const last = d.last, usage = d.formations.find((f) => f.f === b.formation);
    const caption = mode === 'last'
      ? h('a.small.muted', { href: `#/match/${last.matchday}/${last.matchId}/direct` }, `J${last.matchday} ${last.home ? 'contre' : 'à'} ${tname(last.oppId)} (${last.gf}-${last.ga}) · voir le match`)
      : h('span.small.muted', `Système joué ${usage ? usage.n : 1} fois sur ${d.n}${b.absent ? ` · ${b.absent} absent${b.absent > 1 ? 's' : ''} en ce moment` : ''}`);
    box.replaceChildren(
      title ? h('div.row.gap-s.board-club', badge(d.teamId, 26), h('b.grow.ellip', tname(d.teamId)), h('a.small', { href: `#/equipe/${d.teamId}`, style: { color: 'var(--volt-t)', fontWeight: 600 } }, 'Fiche du club')) : null,
      seg([['last', 'Dernier onze'], ['typical', 'Onze type']], mode, (v) => { mode = view.mode = v; paint(); }),
      h('div.row.between.gap.board-head', h('b.board-sys', b.formation), caption),
      field,
      h('div.row.gap-s.wrap.mt-s', d.formations.map((f) => h('span.chip' + (f.f === b.formation ? '.volt' : ''), `${f.f} ×${f.n}`))),
      h('div.row.gap.mt-s', h('p.tiny.muted.grow', { style: { margin: 0 } }, 'Déplace les pions pour tester ta compo. Touche un joueur pour ouvrir sa fiche.'), reset,
        h('button.btn.sm', { type: 'button', onclick: async () => {
          const pos = moved.get(key) || {};
          try { await shareBoard({ teamId: d.teamId, name: tname(d.teamId), label: touched() ? 'Ma compo' : mode === 'last' ? `Le onze · J${last.matchday}` : 'Le onze type', formation: touched() ? null : b.formation, color: team(d.teamId).color, players: b.players.map((p) => ({ name: p.name, num: p.num, x: (pos[p.id] || [p.x])[0], y: (pos[p.id] || [0, p.y])[1] })) }); } catch (e) { toast('Le partage n\'a pas abouti.'); }
        } }, 'Partager')));
  };
  box.append(h('div.skel-row', { style: { height: '320px' } }));
  api(`/l1/teams/${teamId}/board`).then((r) => { d = r; paint(); }).catch(() => box.replaceChildren(h('div.card', h('p.small.muted', 'La palette n\'a pas pu être chargée.'))));
  return box;
}

// --- Le hub -------------------------------------------------------------------------------------------------------
const rec = (r) => `${r.w}V ${r.d}N ${r.l}D`;
const leaderRow = (label, p, value) => (p ? h('a.li.jr-row', { href: `#/joueurs/${p.id}` }, face(p, 36), h('div.grow', h('div.jr-name.ellip', p.name), h('div.tiny.muted', label)), value) : null);

function clubSection(fav, t, status, squad) {
  const T = team(fav);
  const streak = { wins: 'victoires de suite', losses: 'défaites de suite', unbeaten: 'matchs sans défaite', winless: 'matchs sans victoire', draws: 'nuls de suite' }[t.streak && t.streak.type];
  const next = t.next[0];
  const all = squad ? [...squad.G, ...squad.D, ...squad.M, ...squad.A] : [];
  const best = (f, ok = () => true) => all.filter(ok).sort((a, b) => f(b) - f(a))[0];
  const scorer = best((p) => p.g * 1000 - p.min, (p) => p.g > 0), passer = best((p) => p.a * 1000 - p.min, (p) => p.a > 0), rated = best((p) => p.r || 0, (p) => p.r != null && p.min >= 270);
  const c = status && status.counts;
  return [
    h('div.club-card',
      h('a.row.gap', { href: `#/equipe/${fav}` }, badge(fav, 50), h('div.grow', h('b', T.name), h('div.small.muted', t.streak && t.streak.n >= 2 && streak ? `${t.streak.n} ${streak}` : rec(t.overall))), h('div.club-rk', h('b', nth(t.rank)), h('span', `${t.overall.pts} points`))),
      next ? h('a.club-next', { href: `#/match/${next.matchday}/${next.matchId}` }, h('span', h('b', `${next.home ? 'Reçoit' : 'Va à'} ${tname(next.oppId)}`), ` ${dayLabel(next.kickoff).toLowerCase()}, ${hhmm(next.kickoff)}`), icon('next', 16)) : null,
      c && c.absent ? h('a.club-next', { href: `#/equipe/${fav}` }, h('span', h('b', `${c.absent} absent${c.absent > 1 ? 's' : ''}`), c.regulars ? ` dont ${c.regulars} titulaire${c.regulars > 1 ? 's' : ''}` : ''), icon('next', 16)) : null),
    h('details.more', h('summary', h('span', `${T.name} en chiffres`), icon('down', 18)),
    h('div.tiles.four', tile(t.overall.winPct + ' %', 'de victoires'), tile(dec(t.avg.gf, 2), 'buts / match'), tile(dec(t.avg.xgf, 2), 'xG pour'), tile(dec(t.avg.xga, 2), 'xG contre')),
    scorer || passer || rated ? h('div.list.mt-s', leaderRow('Meilleur buteur du club', scorer, scorer ? h('div.jr-val', h('b.num', scorer.g), h('span', 'buts')) : null),
      leaderRow('Meilleur passeur', passer, passer ? h('div.jr-val', h('b.num', passer.a), h('span', 'passes')) : null),
      leaderRow('Meilleure note Cliquebet', rated, rated ? note(rated.r) : null)) : null,
    squad && squad.value ? h('p.tiny.muted.mt-s', `Valeur de l'effectif : ${eur(squad.value)} (${squad.valued} joueurs renseignés).`) : null),
  ];
}

function leagueSection(table) {
  const by = (f) => table.slice().sort((a, b) => f(b) - f(a))[0];
  const leader = table.find((x) => x.rank === 1) || table[0], second = table.find((x) => x.rank === 2);
  const attack = by((x) => x.gf), defence = by((x) => -x.ga);
  const formPts = (x) => x.form.reduce((s, r) => s + (r === 'W' ? 3 : r === 'D' ? 1 : 0), 0);
  const hot = by(formPts), cold = by((x) => -formPts(x));
  const row = (label, x, value) => h('a.li', { href: `#/equipe/${x.teamId}` }, badge(x.teamId, 32), h('div.grow', h('div.tiny.muted', label), h('b', tname(x.teamId))), value);
  return [
    h('div.club-card', h('a.row.gap', { href: `#/equipe/${leader.teamId}` }, badge(leader.teamId, 50), h('div.grow', h('b', tname(leader.teamId)), h('div.small.muted', second ? `${leader.pts - second.pts} point${leader.pts - second.pts > 1 ? 's' : ''} d'avance sur ${tname(second.teamId)}` : rec(leader))), h('div.club-rk', h('b', '1er'), h('span', `${leader.pts} points`)))),
    h('div.list.mt-s',
      row('Meilleure attaque', attack, h('div.jr-val', h('b.num', attack.gf), h('span', 'buts'))),
      row('Meilleure défense', defence, h('div.jr-val', h('b.num', defence.ga), h('span', 'encaissés'))),
      row('En forme', hot, formDots(hot.form)),
      cold.teamId !== hot.teamId ? row('En panne', cold, formDots(cold.form)) : null),
    h('a.li', { href: '#/moi' }, h('div.grow', h('b', 'Choisis ton club de cœur'), h('div.small.muted', 'Le Scout s\'ouvrira sur lui : sa forme, son onze, ses absents')), icon('next', 16)),
  ];
}

let scoutRefresh = () => {};
export async function scoutPage({ refresh }) {
  scoutRefresh = refresh;
  const fav = S.me.favTeam || 0;
  const quiet = (p) => p.catch(() => null);
  const [lg, t, status, squad, tops, ai] = await Promise.all([
    api('/stats/league'), fav ? quiet(api(`/stats/team/${fav}`)) : null, fav ? quiet(api(`/l1/teams/${fav}/status`)) : null, fav ? quiet(api(`/l1/teams/${fav}/squad`)) : null,
    quiet(api('/l1/players?tops=1&limit=1')), quiet(api('/coach/status')),
  ]);
  const table = lg.table.slice().sort((a, b) => a.rank - b.rank), L = lg.league;
  if (!view.team || !S.teams.has(view.team)) view.team = fav || (table[0] && table[0].teamId) || [...S.teams.keys()][0];

  // Palettes : un club à la fois, choisi dans la rangée d'écussons
  const boardBox = h('div');
  const picker = h('div.club-picker', { role: 'tablist', 'aria-label': 'Choisir un club' });
  const pick = (id, scroll) => {
    view.team = id;
    picker.querySelectorAll('button').forEach((b) => { const on = Number(b.dataset.id) === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); if (on && scroll) b.scrollIntoView({ block: 'nearest', inline: 'center' }); });
    boardBox.replaceChildren(boardBlock(id, { title: true }));
  };
  table.forEach((x) => picker.append(h('button', { type: 'button', role: 'tab', 'data-id': x.teamId, 'aria-label': tname(x.teamId), onclick: () => pick(x.teamId) }, badge(x.teamId, 32), h('small', team(x.teamId).abbr))));
  pick(view.team);
  setTimeout(() => { const on = picker.querySelector('.on'); if (on) picker.scrollLeft = Math.max(0, on.offsetLeft - picker.clientWidth / 2 + 24); }, 0);

  // Classement resserré : le haut du tableau, et ton club s'il est plus bas
  const favRow = fav ? table.find((x) => x.teamId === fav) : null;
  const shown = table.slice(0, 5).concat(favRow && favRow.rank > 5 ? [favRow] : []);
  const mini = h('div', h('table.t', h('thead', h('tr', h('th', 'Équipe'), h('th', 'J'), h('th', 'Diff.'), h('th', 'Pts'))),
    h('tbody', shown.map((x, i) => h('tr' + (x.teamId === fav ? '.me' : ''), { style: { cursor: 'pointer' }, onclick: () => { location.hash = `#/equipe/${x.teamId}`; } },
      h('td', h('a.row.gap-s', { href: `#/equipe/${x.teamId}`, style: { paddingLeft: '8px', borderTop: i === 5 ? '1px dashed var(--line)' : null } }, h('b.num', { style: { width: '18px' } }, x.rank), badge(x.teamId, 24), h('span.ellip', { style: { maxWidth: '130px' } }, tname(x.teamId)))),
      h('td', x.p), h('td', (x.gd > 0 ? '+' : '') + x.gd), h('td.strong', x.pts))))));
  const T = tops && tops.tops;
  const topCard = (title, items, val) => (items && items.length ? h('a.jr-top', { href: '#/joueurs' }, h('div.tiny.muted', title),
    items.map((p, i) => h('div.row.gap-s', h('b.num', i + 1), p.ph ? face(p, 22) : badge(p.teamId, 18), h('span.grow.ellip', p.name), h('b.num', val(p))))) : null);
  const topCards = T ? [topCard('Buteurs', T.goals, (p) => p.g), topCard('Passeurs', T.assists, (p) => p.a), topCard('Meilleures notes', T.rating, (p) => dec(p.r, 1))].filter(Boolean) : [];

  // La question part dans la discussion avec le Scout IA
  const ask = (q) => { try { sessionStorage.setItem('cb_coach', JSON.stringify({ q })); } catch { /* ignore */ } location.hash = '#/coach'; };
  const q = h('input', { type: 'text', maxLength: 600, 'aria-label': 'Ta question au Scout', placeholder: fav ? `Qui est blessé à ${tname(fav)} ?` : 'Qui est en forme en ce moment ?' });
  const on = ai && ai.enabled, st_ = fav && t && t.streak && t.streak.n >= 2 ? { wins: 'victoires de suite', losses: 'défaites de suite', unbeaten: 'matchs sans défaite', winless: 'matchs sans victoire', draws: 'nuls de suite' }[t.streak.type] : null;
  return h('div', appHead(() => scoutRefresh()),
    on ? [h('h1.title', 'Un doute ? Demande au Scout.'),
      h('form.ask', { onsubmit: (e) => { e.preventDefault(); if (q.value.trim()) ask(q.value.trim()); } }, q, h('button', { type: 'submit', 'aria-label': 'Envoyer' }, icon('up', 20))),
      h('div.list.plain', ['Mes trois pronos les plus sûrs de la journée', 'Où tenter un coup contre la cote', 'Quel match doubler cette semaine'].map((x) => h('button.li', { type: 'button', onclick: () => ask(x) }, h('span.grow', x), icon('next', 16))))]
      : [h('h1.title', fav && t ? `${tname(fav)} est ${nth(t.rank)}${st_ ? `, ${t.streak.n} ${st_}` : ''}.` : 'La Ligue 1 en ce moment.'), h('p.lede', 'Le Scout IA répondra à tes questions dès que sa clé sera installée.')],
    h('div.sect', h('h2', fav && t ? 'Ton club' : 'Le leader')),
    fav && t ? clubSection(fav, t, status, squad) : leagueSection(table),
    h('div.sect', h('h2', 'Ligue 1'), h('a', { href: '#/stats' }, 'Tout voir')),
    mini,
    h('div.sect', h('h2', 'Palettes tactiques')),
    picker, boardBox,
    h('div.sect', h('h2', 'La saison en chiffres')),
    topCards.length ? h('div.jr-tops.mt', topCards) : null,
    h('div.tiles.mt', tile(dec(L.avgGoals, 2), 'buts par match', 'volt'), tile(L.homeWinPct + ' %', 'victoires à domicile'), tile(L.over25Pct + ' %', 'plus de 2,5 buts')),
    h('div.list.mt',
      h('a.li', { href: '#/joueurs' }, h('div.grow', h('b', 'Tous les joueurs'), h('div.tiny.muted', 'Annuaire, fiches scout, photos, blessés')), icon('next', 16)),
      h('a.li', { href: '#/stats' }, h('div.grow', h('b', 'Classement et tendances'), h('div.tiny.muted', 'Domicile, extérieur, forme, scores les plus fréquents')), icon('next', 16))),
    h('p.tiny.muted.mt', `Chiffres calculés sur les ${L.played} matchs joués cette saison. Les compos viennent des feuilles de match ; le onze type est une estimation de l'app, pas une annonce du club.`));
}
