// Stats : classement de Ligue 1, tendances du championnat, fiche d'équipe.
import { S, api, h, badge, formDots, seg, tile, nth, dm, RES } from './lib.js';
import { top, bell } from './app.js';
import { squadStatus, squadList } from './players.js';
import { boardBlock } from './scout.js';

const dec = (x, n = 2) => (x == null ? '–' : x.toFixed(n).replace('.', ','));
let tab = 'table', venue = 'all';

export async function statsPage({ refresh }) {
  const d = await api('/stats/league');
  const L = d.league;
  const rows = d.table.map((t) => ({ t, r: venue === 'home' ? t.home : venue === 'away' ? t.away : t })).sort((a, b) => (venue === 'all' ? a.t.rank - b.t.rank : (b.r.pts - a.r.pts) || (b.r.gd - a.r.gd)));
  const zone = (i) => (venue !== 'all' ? '' : i < 3 ? 'var(--volt)' : i === 3 ? 'var(--cyan)' : i >= rows.length - 2 ? 'var(--coral)' : i === rows.length - 3 ? 'var(--amber)' : 'transparent');
  const table = h('div',
    h('div.mt', seg([['all', 'Général'], ['home', 'Domicile'], ['away', 'Extérieur']], venue, (v) => { venue = v; refresh(); })),
    h('div.card.mt', { style: { padding: '4px 8px', overflowX: 'auto' } }, h('table.t', h('thead', h('tr', h('th', 'Équipe'), h('th', 'J'), h('th', 'V'), h('th', 'N'), h('th', 'D'), h('th', '+/−'), venue === 'all' ? h('th', 'xG') : null, h('th', 'Pts'))),
      h('tbody', rows.map(({ t, r }, i) => h('tr', { style: { cursor: 'pointer' }, onclick: () => { location.hash = `#/equipe/${t.teamId}`; } },
        h('td', h('a.row.gap-s', { href: `#/equipe/${t.teamId}`, style: { boxShadow: `inset 3px 0 0 ${zone(i)}`, paddingLeft: '8px' } }, h('b.num', { style: { width: '18px' } }, i + 1), badge(t.teamId, 24), h('span.ellip', { style: { maxWidth: '92px' } }, S.teams.get(t.teamId).name))),
        h('td', r.p), h('td', r.w), h('td', r.d), h('td', r.l), h('td', (r.gd > 0 ? '+' : '') + r.gd), venue === 'all' ? h('td.muted', dec(t.xgf, 1)) : null, h('td.strong', r.pts)))))),
    venue === 'all' ? h('p.tiny.muted.mt-s', 'Vert : Ligue des champions · Bleu : barrage · Orange : barrage de relégation · Rouge : relégation. xG : buts attendus par match, estimés par l\'app à partir des tirs.') : null,
    h('div.sect', h('h2', 'Forme du moment')),
    h('div.list', d.table.slice().sort((a, b) => b.form.filter((x) => x === 'W').length * 3 + b.form.filter((x) => x === 'D').length - (a.form.filter((x) => x === 'W').length * 3 + a.form.filter((x) => x === 'D').length)).slice(0, 6)
      .map((t) => h('a.li', { href: `#/equipe/${t.teamId}` }, badge(t.teamId, 30), h('span.grow', S.teams.get(t.teamId).name), formDots(t.form)))));
  const trends = h('div',
    h('div.sect', h('h2', 'Qui gagne en Ligue 1 ?')),
    h('div.card', h('div.prob', h('i.ph', { style: { width: L.homeWinPct + '%' } }, L.homeWinPct + ' %'), h('i.pd', { style: { width: L.drawPct + '%' } }, L.drawPct + ' %'), h('i.pa', { style: { width: L.awayWinPct + '%' } }, L.awayWinPct + ' %')),
      h('div.legend', h('span', 'Domicile'), h('span', 'Nul'), h('span', 'Extérieur')), h('p.tiny.muted.mt-s', `Sur les ${L.played} matchs joués cette saison.`)),
    h('div.tiles.mt', tile(dec(L.avgGoals), 'buts par match', 'volt'), tile(L.over25Pct + ' %', 'plus de 2,5 buts'), tile(L.bttsPct + ' %', 'les 2 équipes marquent')),
    h('div.tiles.mt-s', { style: { gridTemplateColumns: '1fr 1fr' } }, tile(dec(L.avgHomeGoals), 'buts à domicile'), tile(dec(L.avgAwayGoals), 'buts à l\'extérieur')),
    h('div.sect', h('h2', 'Les scores qui tombent le plus')),
    h('div.card', L.topScores.map((s) => h('div.row.gap', { style: { padding: '6px 0' } }, h('b.num', { style: { width: '44px', fontSize: '20px' } }, s.score), h('div.progress.grow', h('i', { style: { width: Math.min(100, s.pct * 6) + '%' } })), h('span.small.muted', { style: { width: '42px', textAlign: 'right' } }, s.pct + ' %'))),
      h('p.tiny.muted.mt-s', 'Un indice pour tes scores exacts : le 2-1, le 1-1 et le 1-0 reviennent bien plus souvent que les scores fleuves.')));
  return h('div', h('header.top', h('h1', 'Stats'), bell()), h('a.li.jr-entry', { href: '#/joueurs' }, h('span', '🧑‍🤝‍🧑'), h('div.grow', h('b', 'Joueurs de Ligue 1'), h('div.tiny.muted', 'Annuaire, fiches scout, valeurs, blessés')), h('span.muted', '›')), seg([['table', 'Classement L1'], ['trends', 'Tendances']], tab, (v) => { tab = v; refresh(); }), tab === 'table' ? table : trends);
}

export async function teamPage({ args }) {
  const id = Number(args[0]);
  const t = await api(`/stats/team/${id}`);
  const T = S.teams.get(id);
  const rec = (r) => `${r.w}V ${r.d}N ${r.l}D`;
  const res = (g) => h('a.li', { href: `#/match/${g.matchday}/${g.matchId}/direct` }, h('span.form', h('i.' + RES[g.res][1], RES[g.res][0])), badge(g.oppId, 26),
    h('div.grow', h('div.small', `${g.home ? 'vs' : 'à'} ${S.teams.get(g.oppId).name}`), h('div.tiny.muted', `J${g.matchday} · adversaire ${nth(g.oppRank)}${g.xgf != null ? ` · xG ${dec(g.xgf, 1)}-${dec(g.xga, 1)}` : ''}`)), h('b.num', { style: { fontSize: '20px' } }, `${g.gf}-${g.ga}`));
  const streak = { wins: 'victoires de suite', losses: 'défaites de suite', unbeaten: 'matchs sans défaite', winless: 'matchs sans victoire', draws: 'nuls de suite' }[t.streak && t.streak.type];
  return h('div',
    top(T.name, { back: true }),
    h('div.card.center', badge(id, 72), h('h2.mt-s', T.name), h('p.muted', `${nth(t.rank)} sur ${t.teams} · ${t.overall.pts} pts · ${rec(t.overall)}`), t.streak && t.streak.n >= 2 && streak ? h('span.chip.volt.mt-s', `${t.streak.n} ${streak}`) : null,
      S.me.favTeam === id ? h('div.mt-s', h('span.chip.gold', '❤️ Ton club de cœur')) : null),
    h('div.tiles.mt', tile(t.overall.winPct + ' %', 'de victoires', 'volt'), tile(dec(t.avg.gf), 'buts marqués / match'), tile(dec(t.avg.ga), 'buts encaissés / match')),
    h('div.tiles.four.mt-s', tile(dec(t.avg.xgf), 'xG estimé pour'), tile(dec(t.avg.xga), 'xG estimé contre'), tile(dec(t.avg.shots, 1), 'tirs / match'), tile(Math.round(t.avg.poss) + ' %', 'possession')),
    h('div.sect', h('h2', 'Domicile / extérieur')),
    h('div.tiles', { style: { gridTemplateColumns: '1fr 1fr' } }, h('div.tile', h('b', t.home.winPct + ' %'), h('span', 'de victoires à domicile'), h('span', `${rec(t.home)} · ${t.home.gf}-${t.home.ga}`)), h('div.tile', h('b', t.away.winPct + ' %'), h('span', 'de victoires à l\'extérieur'), h('span', `${rec(t.away)} · ${t.away.gf}-${t.away.ga}`))),
    h('div.sect', h('h2', 'Selon l\'adversaire')),
    h('div.tiles', [['top', 'contre le top 6'], ['mid', 'contre le milieu'], ['bottom', 'contre les 6 derniers']].map(([k, label]) => h('div.tile', h('b', t.vs[k].p ? t.vs[k].winPct + ' %' : '–'), h('span', label), h('span', t.vs[k].p ? rec(t.vs[k]) : 'pas encore joué')))),
    h('div.tiles.four.mt-s', tile(t.pct.cleanSheet + ' %', 'sans encaisser'), tile(t.pct.failedToScore + ' %', 'sans marquer'), tile(t.pct.btts + ' %', 'les 2 marquent'), tile(t.pct.over25 + ' %', '+ de 2,5 buts')),
    t.topScores.length ? h('div.card.mt-s', h('div.tiny.muted', 'Ses scores les plus fréquents (buts pour - contre)'), h('div.row.gap-s.wrap.mt-s', t.topScores.map((s) => h('span.pick', h('b', s.score), `×${s.n}`)))) : null,
    t.next.length ? [h('div.sect', h('h2', 'À venir')), h('div.list', t.next.map((g) => h('a.li', { href: `#/match/${g.matchday}/${g.matchId}` }, badge(g.oppId, 26), h('div.grow', h('div.small', `${g.home ? 'vs' : 'à'} ${S.teams.get(g.oppId).name}`), h('div.tiny.muted', `J${g.matchday} · ${dm(g.kickoff)} · adversaire ${nth(g.oppRank)}`)))))] : null,
    h('div.sect', h('h2', 'Résultats')), h('div.list', t.results.map(res)),
    h('div.sect', h('h2', 'Palette tactique')), boardBlock(id),
    h('div.sect', h('h2', 'État de forme')), squadStatus(id, { title: false }), squadList(id)); // blessés, suspendus, effectif (public/js/players.js)
}
