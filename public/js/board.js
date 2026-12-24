// Classements (clique, championnat des duels, global), bilan de journée, profil joueur, duel.
import { S, api, h, icon, toast, fail, avatar, badge, seg, empty, tile, pts, nth, num, plural, KIND, leagueQ, currentLeague, dm } from './lib.js';
import { top, bell, leaguePill } from './app.js';
import { pointsChip } from './pronos.js';
import { shareInvite, createLeagueSheet, joinLeagueSheet } from './league.js';
import { shareCard } from './share.js';
import { dayStatsBlock, medalStrip } from './awards.js';

const move = (m) => (m > 0 ? h('span.mv-up.tiny', `▲${m}`) : m < 0 ? h('span.mv-down.tiny', `▼${-m}`) : null);
function rankRow(r, { sub, me = r.userId === S.me.id, href = `#/joueur/${r.userId}`, live } = {}) {
  return h('a.rank-row' + (me ? '.me' : '') + (r.rank === 1 ? '.top1' : ''), { href },
    h('span.rk', r.rank), avatar(r.emoji, 36, r.userId),
    h('div', { style: { minWidth: 0 } }, h('div.nm.ellip', me ? `${r.name} (toi)` : r.name, ' ', move(r.move)), sub ? h('div.sub.ellip', sub) : null),
    h('div.tot', r.total, h('small', live ? h('span.live-pts', `${pts(live)} en direct`) : 'pts')));
}

let scope = null, mode = 'points', dayFilter = null, page = 0;
// Depuis le bandeau « Ton duel » : ouvrir le classement sur le championnat des duels
export const showDuels = () => { scope = 'league'; mode = 'duels'; };

async function leaguePoints(refresh) {
  const lb = await api(`/leaderboard?league=${S.league}${dayFilter ? `&matchday=${dayFilter}` : ''}`);
  if (lb.liveNow) S.poll = refresh;
  const me = lb.rows.find((r) => r.userId === S.me.id);
  const done = S.state.matchdays.filter((d) => d.state !== 'todo' && Date.parse(d.first) < Date.now());
  const sel = h('select.input', { 'aria-label': 'Période', style: { minHeight: '42px', padding: '6px 12px', fontSize: '14px' }, onchange: (e) => { dayFilter = Number(e.target.value) || null; refresh(); } },
    h('option', { value: '' }, 'Général'), done.slice().reverse().map((d) => h('option', { value: d.n, selected: d.n === dayFilter }, `Journée ${d.n}`)));
  const sub = (r) => [dayFilter ? null : `🎯 ${r.exact + r.upset}`, r.malusTaken && !dayFilter ? `💣 −${r.malusTaken * lb.penalty}` : null, !dayFilter && (r.derbyWon || r.derbyLost) ? `🔥 ${r.derbyWon}V-${r.derbyLost}D` : null].filter(Boolean).join('  ·  ');
  const c = lb.coach;
  const diff = c && me ? (dayFilter ? me.total : me.matchPts) - c.total : 0;
  const beat = c ? lb.rows.filter((r) => (dayFilter ? r.total : r.matchPts) > c.total).length : 0; // accord : « 0/1 le bat », « 3/8 le battent »
  const lastDone = done.filter((d) => d.state === 'done').pop();
  return h('div',
    h('div.row.gap.mt', h('div.grow', sel), lastDone ? h('a.btn.sm.ghost', { href: `#/bilan/${dayFilter || lastDone.n}` }, '🏆 Bilan') : null),
    lb.liveNow ? h('p.small.mt-s', h('span.chip.live', 'En direct'), ' Le classement bouge avec les scores.') : null,
    h('div.list.mt', lb.rows.map((r) => rankRow(r, { sub: sub(r), live: r.live }))),
    dayFilter ? null : h('p.tiny.muted.mt-s', '🎯 scores exacts · 💣 points perdus sur les malus des autres · 🔥 derbys gagnés et perdus'),
    c && me ? h('div.card.mt', h('div.row.gap', avatar('🤖', 40), h('div.grow', h('b', `Le Coach : ${c.total} pts`), h('div.small.muted', diff > 0 ? `Tu bats la machine de ${plural(diff, 'point')} (hors malus et derbys).` : diff < 0 ? `Le Coach te met ${plural(-diff, 'point')} dans la vue (hors malus et derbys).` : 'Égalité parfaite avec la machine.')),
      h('span.chip' + (diff >= 0 ? '.volt' : '.coral'), `${beat}/${lb.rows.length} ${beat > 1 ? 'le battent' : 'le bat'}`))) : null,
    lb.titles && lb.titles.length ? [h('div.sect', h('h2', 'Les titres de la clique')), h('div.titles', lb.titles.map((t) => h('div.title-card', h('div.e', t.emoji), h('b', t.label), h('span', t.userId === S.me.id ? 'Toi' : t.name), h('span', `${t.value} ${t.unit}`))))] : null,
    lb.league.prize || lb.league.forfeit ? h('a.card.mt', { href: `#/clique/${S.league}`, style: { display: 'block' } },
      lb.league.prize ? h('div', '🏆 ', h('b', 'À gagner : '), lb.league.prize) : null, lb.league.forfeit ? h('div.mt-s', '😈 ', h('b', 'Gage du dernier : '), lb.league.forfeit) : null) : null,
    lb.rows.length < 4 ? h('div.card.hl.mt', h('h3', 'Plus on est de fous…'), h('p.small.muted.mt-s', 'Une clique devient vraiment drôle à partir de 4 joueurs : duels chaque journée, malus et chambrage.'), h('button.btn.block.mt', { onclick: () => shareInvite(currentLeague()) }, icon('share', 18), 'Inviter mes potes')) : h('button.btn.block.ghost.mt', { onclick: () => shareInvite(currentLeague()) }, icon('share', 18), 'Inviter un joueur'));
}

async function championship() {
  const d = await api(`/leagues/${S.league}/duels`);
  if (!d.rounds.length) return empty('⚔️', 'Le championnat démarre à la prochaine journée', 'Chaque journée de Ligue 1, tu affrontes un membre de ta clique en duel : victoire 3 points, nul 1. Il faut être au moins deux.');
  const who = (x, r) => h('div.row.gap-s' + (r ? '' : ''), { style: { flex: 1, minWidth: 0, justifyContent: r ? 'flex-start' : 'flex-end', flexDirection: r ? 'row' : 'row-reverse' } }, avatar(x.emoji, 28, x.userId), h('span.ellip' + (x.userId === S.me.id ? '' : '.muted'), { style: { fontWeight: x.userId === S.me.id ? 700 : 500 } }, x.userId === S.me.id ? 'Toi' : x.name));
  return h('div',
    h('p.small.muted.mt', 'Chaque journée, un duel contre un membre de ta clique : celui qui marque le plus de points l\'emporte. Victoire 3 pts, nul 1.'),
    h('div.card.mt', { style: { padding: '6px 10px' } }, h('table.t', h('thead', h('tr', h('th', 'Championnat'), h('th', 'J'), h('th', 'V'), h('th', 'N'), h('th', 'D'), h('th', '+/−'), h('th', 'Pts'))),
      h('tbody', d.table.map((r) => h('tr' + (r.userId === S.me.id ? '.me' : ''), h('td', h('span.row.gap-s', h('b.num', r.rank), avatar(r.emoji, 24, r.userId), h('span.ellip', { style: { maxWidth: '110px' } }, r.name), r.streak >= 3 ? '🔥' : null)), h('td', r.p), h('td', r.w), h('td', r.d), h('td', r.l), h('td', pts(r.pf - r.pa)), h('td.strong', r.pts)))))),
    d.rounds.map((r) => [h('div.sect', h('h2', `Journée ${r.n}`), h('span.small.muted', r.state === 'next' ? `à venir · ${dm(r.first)}` : r.state === 'live' ? 'en cours' : 'terminée')),
      h('div.list', r.pairs.map((p) => { const mine = p.a.userId === S.me.id || p.b.userId === S.me.id; return h('div.li', { style: mine ? { background: 'color-mix(in srgb, var(--volt) 7%, transparent)' } : {} }, who(p.a, false), h('b.num', { style: { fontSize: '22px', minWidth: '64px', textAlign: 'center' } }, p.a.score == null ? 'vs' : `${p.a.score} - ${p.b.score}`), who(p.b, true)); }))]));
}

async function globalBoard(refresh) {
  // « Tous les joueurs » porte toujours sur la saison : le filtre de période (dayFilter) ne vaut que pour « Ma clique »
  const g = await api(`/leaderboard?page=${page}`);
  const inPage = g.rows.some((r) => r.userId === S.me.id);
  return h('div',
    h('div.card.hl.mt', h('div.row.between', h('div', h('div.small.muted', 'Ta place dans la compétition Cliquebet'), h('div', { style: { font: '900 extra-condensed 48px/1 var(--disp)' } }, g.me ? nth(g.me.rank) : '–', h('span.muted', { style: { fontSize: '18px' } }, ` sur ${num(g.players)}`))), h('div.tot', { style: { font: '900 extra-condensed 41px/1 var(--disp)', textAlign: 'right' } }, g.me ? g.me.total : 0, h('div.tiny.muted', 'points')))),
    !inPage && g.around && g.around.length ? [h('div.sect', h('h2', 'Autour de toi')), h('div.list', g.around.map((r) => rankRow(r, { sub: plural(r.exact + r.upset, 'exact') })))] : null,
    h('div.sect', h('h2', page ? `Places ${page * g.pageSize + 1} à ${page * g.pageSize + g.rows.length}` : 'Le top')),
    h('div.list', g.rows.map((r) => rankRow(r, { sub: plural(r.exact + r.upset, 'exact') }))),
    h('div.row.gap.mt', page ? h('button.btn.sm.ghost.grow', { onclick: () => { page--; refresh(); } }, 'Précédents') : null, g.rows.length === g.pageSize && (page + 1) * g.pageSize < Math.min(g.players, 1000) ? h('button.btn.sm.ghost.grow', { onclick: () => { page++; refresh(); } }, 'Suivants') : null),
    h('p.tiny.muted.center.mt', 'Classement global : points de tes pronos, bonus et paris de saison. Malus, derbys et duels ne comptent que dans ta clique.'));
}

export async function board({ refresh }) {
  const lg = currentLeague();
  if (scope == null) scope = lg ? 'league' : 'global';
  if (!lg) scope = 'global';
  const body = scope === 'global' ? await globalBoard(refresh) : mode === 'duels' ? await championship() : await leaguePoints(refresh);
  return h('div',
    h('header.top', h('h1', 'Classement'), h('a.chip', { href: '#/stats', style: { marginLeft: 'auto' } }, icon('chart', 14), 'Stats Ligue 1'), bell()),
    lg ? h('div.row.gap', h('div.grow', leaguePill(() => { scope = 'league'; refresh(); })))
      : h('div.card.hl', h('h3', 'Crée ta clique pour le vrai classement'), h('p.small.muted.mt-s', 'Entre potes : duels chaque journée, malus, derbys et Gazette.'), h('div.row.gap.mt', h('button.btn.sm.grow', { onclick: () => createLeagueSheet() }, 'Créer ma clique'), h('button.btn.sm.ghost.grow', { onclick: () => joinLeagueSheet() }, 'J\'ai un code'))),
    lg ? h('div.mt', seg([['league', 'Ma clique'], ['global', 'Tous les joueurs']], scope, (v) => { scope = v; page = 0; refresh(); })) : null,
    lg && scope === 'league' ? h('div.mt-s', seg([['points', 'Aux points'], ['duels', 'Championnat (duels)']], mode, (v) => { mode = v; refresh(); })) : null,
    body);
}

// --- Bilan de la journée -----------------------------------------------------
export async function bilan({ args, refresh }) {
  const n = Number(args[0]) || S.state.currentMatchday;
  const r = await api(`/recap/${n}${leagueQ()}`).catch((e) => { if (e.status === 404) return null; throw e; });
  if (!r) return h('div', top('Bilan', { back: '#/classement' }), empty('🗓️', 'Journée inconnue', 'Cette journée n\'existe pas dans le calendrier de la saison.', h('a.btn', { href: '#/classement' }, 'Voir le classement')));
  const md = S.state.matchdays.find((x) => x.n === n) || {};
  // Journée à venir : pas encore de bilan, on dit où en sont les pronos
  if (!r.started) return h('div', top(`Bilan J${n}`, { back: '#/classement' }),
    h('div.card.hl.center', h('div.small.muted', `Journée ${n} à venir`), h('h2.mt-s', 'Le bilan arrive après les matchs'),
      h('p.small.muted.mt-s', md.total ? `${md.myPreds === md.total ? 'Tes pronos sont posés' : 'Tes pronos'} : ${md.myPreds}/${md.total}. Les points tombent dès les premiers coups de sifflet final.` : 'Les points tombent dès les premiers coups de sifflet final.'),
      h('a.btn.block.mt', { href: `#/pronos/${n}` }, md.total && md.myPreds < md.total ? 'Poser mes pronos' : 'Voir mes pronos')),
    h('div.row.gap.mt', n > 1 ? h('a.btn.sm.line.grow', { href: `#/bilan/${n - 1}` }, `J${n - 1}`) : null, n < 34 ? h('a.btn.sm.line.grow', { href: `#/bilan/${n + 1}` }, `J${n + 1}`) : null));
  const L = r.league;
  let gz = null;
  if (L) gz = await api(`/leagues/${L.id}/gazette/${n}`).catch(() => null);
  const st = await api(`/daystats/${n}`).catch(() => null);
  const mini = (x) => h('a.rank-row' + (x.userId === S.me.id ? '.me' : '') + (x.rank === 1 ? '.top1' : ''), { href: `#/joueur/${x.userId}`, style: { minHeight: '50px' } }, h('span.rk', x.rank), avatar(x.emoji, 30, x.userId), h('div.nm.ellip', x.userId === S.me.id ? 'Toi' : x.name, ' ', move(x.move)), h('div.tot', { style: { fontSize: '22px' } }, x.total));
  const d = r.duel, me = L && L.general.find((x) => x.userId === S.me.id);
  const gzBox = h('div');
  const paintGz = (text) => { const [head, ...rest] = String(text).split('\n'); gzBox.replaceChildren(h('div.gazette', h('div.kicker', h('span', 'La Gazette de la clique'), h('span', `Journée ${n}`)), h('div.head', head), rest.join('\n').trim())); };
  if (gz && gz.text) paintGz(gz.text);
  else if (gz && L && r.complete) gzBox.replaceChildren(h('div.card', h('h3', '🗞️ La Gazette de la clique'), h('p.small.muted.mt-s', gz.enabled ? 'Le journal de ta clique pour cette journée, rédigé par l\'IA : le héros, la dégringolade, le malus qui fait mal.' : 'Le journal de ta clique, rédigé par l\'IA après chaque journée. Il paraîtra dès que le coach IA sera activé sur le serveur.'),
    gz.enabled ? h('button.btn.block.mt', { onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'Rédaction en cours…'; try { paintGz((await api(`/leagues/${L.id}/gazette/${n}`, { method: 'POST' })).text); } catch (err) { fail(err); e.target.disabled = false; e.target.textContent = 'Faire paraître la Gazette'; } } }, 'Faire paraître la Gazette') : null));
  return h('div',
    top(`Bilan J${n}`, { back: '#/classement' }),
    h('div.card.hl.center', h('div.small.muted', r.complete ? `Journée ${n} terminée${L ? ' · ' + L.name : ''}` : `Journée ${n} en cours`), h('div.big-gain' + (r.gain < 0 ? '.neg' : ''), pts(r.gain), h('small', 'pts')),
      !r.played && !md.myPreds ? h('p.small.muted', 'Tu n\'avais pas pronostiqué cette journée.') : null,
      d && d.state !== 'next' ? h('div.row.gap.mt', { style: { justifyContent: 'center' } }, h('span.chip' + (d.me > d.opp.score ? '.volt' : d.me < d.opp.score ? '.coral' : ''), `⚔️ ${d.state === 'live' ? 'Duel en cours' : d.me > d.opp.score ? 'Duel gagné' : d.me < d.opp.score ? 'Duel perdu' : 'Duel nul'} · ${d.me}-${d.opp.score} contre ${d.opp.name}`)) : null,
      r.coach && r.played ? h('p.small.muted.mt-s', `🤖 Le Coach a marqué ${r.coach.total} pts sur la journée.`) : null),
    L ? [
      h('div.sect', h('h2', 'La journée'), h('span.small.muted', L.name)), h('div.list', L.day.map(mini)),
      r.derbies && r.derbies.length ? h('div.card.mt', r.derbies.map((x) => h('div.row.gap-s.small', { style: { padding: '4px 0' } }, '🔥', badge(x.homeId, 22), badge(x.awayId, 22), h('span', `Derby gagné par ${x.winners.map((id) => (L.day.find((u) => u.userId === id) || {}).name).join(', ')} : ${pts(x.stake)} / ${pts(-x.stake)}`)))) : null,
      h('div.sect', h('h2', 'Le général aujourd\'hui'), me ? h('span.small', { style: { color: 'var(--volt)', fontWeight: 700 } }, `Tu es ${nth(me.rank)} sur ${L.general.length}`) : null), h('div.list', L.general.map(mini)),
    ] : h('div.card.mt', h('p.muted', 'Crée ou rejoins une clique pour voir le bilan entre potes.')),
    dayStatsBlock(st, r),
    h('div.sect', h('h2', 'Tous les joueurs')),
    h('div.tiles', { style: { gridTemplateColumns: '1fr 1fr' } }, tile(nth(r.global.rank), `au général sur ${num(r.global.players)}`), tile(r.global.dayRank ? nth(r.global.dayRank) : '–', `sur la journée (${num(r.global.dayPlayers)} joueurs)`)),
    h('div.mt', gzBox),
    L ? h('button.btn.block.mt', { onclick: () => shareCard(r, currentLeague()).catch(fail) }, icon('share', 18), 'Partager le bilan en story') : null,
    r.leagues.length > 1 ? h('p.tiny.muted.center.mt', 'Change de clique en haut de l\'écran Pronos pour voir un autre bilan.') : null,
    h('div.row.gap.mt', n > 1 ? h('a.btn.sm.line.grow', { href: `#/bilan/${n - 1}` }, `J${n - 1}`) : null, h('a.btn.sm.line.grow', { href: `#/pronos/${n}` }, 'Voir les matchs'), n < 34 ? h('a.btn.sm.line.grow', { href: `#/bilan/${n + 1}` }, `J${n + 1}`) : null));
}

// --- Profil d'un joueur ------------------------------------------------------
export async function player({ args }) {
  const id = Number(args[0]) || S.me.id;
  const p = await api(`/players/${id}`);
  const r = p.row, me = id === S.me.id;
  const strip = await medalStrip(id);
  const days = Object.entries(r.byMatchday).map(([n, v]) => [Number(n), v]).sort((a, b) => a[0] - b[0]);
  const max = Math.max(1, ...days.map((d) => Math.abs(d[1])));
  const hit = r.played ? Math.round(((r.played - r.miss) / r.played) * 100) : 0;
  return h('div',
    top(me ? 'Mon profil' : p.user.username, { back: true }),
    h('div.card.center', avatar(p.user.emoji, 72, p.user.id), h('h2.mt-s', p.user.username), p.user.favTeam ? h('div.row.gap-s.mt-s', { style: { justifyContent: 'center' } }, badge(p.user.favTeam, 22), h('span.small.muted', `Supporter de ${S.teams.get(p.user.favTeam).name}`)) : null,
      h('p.small.muted.mt-s', `${nth(r.rank)} sur ${num(p.players)} joueurs`),
      me ? null : h('a.btn.block.mt', { href: `#/duel/${id}` }, icon('swap', 18), 'Me comparer à ' + p.user.username)),
    strip,
    h('div.tiles.mt', tile(r.total, 'points', 'volt'), tile(r.exact + r.upset, 'scores exacts'), tile(`${hit} %`, 'pronos à points')),
    h('div.tiles.four.mt-s', tile(r.upset, 'contre la cote', 'gold'), tile(r.diff, 'bons écarts'), tile(r.result, 'bons résultats'), tile(r.bonusHits, 'bonus ×2 réussis')),
    days.length ? [h('div.sect', h('h2', 'Points par journée')), h('div.card', h('div.bars', days.map(([n, v]) => h('i' + (v === Math.max(...days.map((d) => d[1])) ? '.on' : ''), { title: `J${n} : ${v} pts`, style: { height: Math.max(3, (Math.abs(v) / max) * 100) + '%' } }))), h('div.legend', h('span', `J${days[0][0]}`), h('span', `moyenne ${(days.reduce((s, d) => s + d[1], 0) / days.length).toFixed(1).replace('.', ',')} pts`), h('span', `J${days[days.length - 1][0]}`)))] : null,
    h('div.sect', h('h2', 'Derniers pronos')),
    p.recent.length ? h('div.list', p.recent.map((x) => h('a.li', { href: `#/match/${x.matchday}/${x.matchId}/clique` }, badge(x.homeId, 26), badge(x.awayId, 26),
      h('div.grow', h('div.small', `${S.teams.get(x.homeId).abbr} ${x.homeScore ?? '–'}-${x.awayScore ?? '–'} ${S.teams.get(x.awayId).abbr}`), h('div.tiny.muted', `J${x.matchday} · prono ${x.home}-${x.away}${x.bonus ? ' ×2' : ''}${x.malus ? ' 💣' : ''}`)), x.points ? h('span.pick.' + KIND[x.points.kind].cls, x.points.pts ? h('b', pts(x.points.pts)) : 'Raté') : h('span.chip.live', 'direct'))))
      : h('div.card.muted.small', 'Ses pronos apparaissent ici après chaque coup d\'envoi.'));
}

// --- Duel : se comparer à un joueur -----------------------------------------------
function lines(series) {
  const W = 320, H = 130, n = series.length, max = Math.max(1, ...series.map((s) => Math.max(s.cumA, s.cumB)));
  const path = (k) => series.map((s, i) => `${i ? 'L' : 'M'}${(n > 1 ? (i / (n - 1)) * (W - 8) : 0) + 4} ${H - 6 - (s[k] / max) * (H - 14)}`).join(' ');
  return h('div', { role: 'img', 'aria-label': 'Évolution des points cumulés des deux joueurs', html: `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="none" style="display:block;height:130px"><path d="${path('cumB')}" fill="none" stroke="#8CC4E6" stroke-width="2.5" stroke-linejoin="round"/><path d="${path('cumA')}" fill="none" style="stroke:var(--volt)" stroke-width="2.5" stroke-linejoin="round"/></svg>` });
}
export async function duel({ args }) {
  const id = Number(args[0]);
  const d = await api(`/compare?a=${S.me.id}&b=${id}`);
  const who = (x, color) => h('div.center', { style: { flex: 1 } }, avatar(x.emoji, 56, x.id), h('div', { style: { fontWeight: 700, marginTop: '6px' } }, x.userId === S.me.id ? 'Toi' : x.name), h('div', { style: { font: '900 extra-condensed 48px/1 var(--disp)', color } }, x.total), h('div.tiny.muted', `${nth(x.rank)} sur ${num(d.players)}`));
  const gap = d.a.total - d.b.total;
  const split = (label, a, b, c, cl) => h('div.card.mt-s', h('div.small.muted', label), h('div.prob.mt-s', a ? h('i.ph', { style: { flex: a } }, a) : null, c ? h('i.pd', { style: { flex: c } }, c) : null, b ? h('i.pa', { style: { flex: b } }, b) : null), h('div.legend', h('span', 'Toi'), h('span', cl), h('span', d.b.name)));
  return h('div',
    top('Duel', { back: true }),
    h('div.card', h('div.row', who(d.a, 'var(--volt)'), h('div.muted', { style: { font: '900 extra-condensed 26px var(--disp)' } }, 'VS'), who(d.b, 'var(--cyan)')),
      h('p.center.mt', gap > 0 ? `Tu as ${plural(gap, 'point')} d'avance.` : gap < 0 ? `${d.b.name} a ${plural(-gap, 'point')} d'avance.` : 'Égalité parfaite.')),
    d.series.length ? [h('div.sect', h('h2', 'La course aux points')), h('div.card', lines(d.series), h('div.legend', h('span', `J${d.series[0].n}`), h('span', `J${d.series[d.series.length - 1].n}`)))] : null,
    d.series.length ? split('Journées remportées', d.matchdayWins.a, d.matchdayWins.b, d.matchdayWins.draw, 'égalités') : null,
    d.matches.total ? split(`Sur les ${d.matches.total} matchs pronostiqués par vous deux`, d.matches.a, d.matches.b, d.matches.draw, 'mêmes points') : null,
    d.matches.total ? h('p.small.muted.center.mt-s', `Vous avez joué exactement le même score ${plural(d.matches.same, 'fois', 'fois')}.`) : null,
    h('div.tiles.mt', { style: { gridTemplateColumns: '1fr 1fr 1fr' } }, tile(`${d.a.exact + d.a.upset} - ${d.b.exact + d.b.upset}`, 'scores exacts'), tile(`${d.a.bonusHits} - ${d.b.bonusHits}`, 'bonus réussis'), tile(`${d.a.malusDealt} - ${d.b.malusDealt}`, 'malus réussis')),
    d.last.length ? [h('div.sect', h('h2', 'Derniers matchs en commun')), h('div.list', d.last.map((x) => h('a.li', { href: `#/match/${x.matchday}/${x.matchId}/clique` }, h('div.grow', h('div.small', `${S.teams.get(x.homeId).abbr} ${x.homeScore}-${x.awayScore} ${S.teams.get(x.awayId).abbr}`), h('div.tiny.muted', `J${x.matchday}`)),
      h('span.pick.' + KIND[x.a.kind].cls, h('b', `${x.a.home}-${x.a.away}`), pts(x.a.pts)), h('span.pick.' + KIND[x.b.kind].cls, h('b', `${x.b.home}-${x.b.away}`), pts(x.b.pts)))))] : null);
}
export { pointsChip, toast };
