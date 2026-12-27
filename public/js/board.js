// Classements (clique, championnat des duels, global), bilan de journée, profil joueur, duel.
import { crestSvg } from './brand.js';
import { plain, S, api, h, icon, toast, fail, avatar, badge, empty, tile, pts, nth, num, plural, KIND, leagueQ, currentLeague, dm } from './lib.js';
import { top, appHead } from './app.js';
import { pointsChip, sc } from './pronos.js';
import { shareInvite, createLeagueSheet, joinLeagueSheet } from './league.js';
import { shareCard } from './share.js';
import { dayStatsBlock, medalStrip } from './awards.js';

const move = (m) => (m > 0 ? h('span.mv-up.tiny', `▲${m}`) : m < 0 ? h('span.mv-down.tiny', `▼${-m}`) : null);
// Une ligne de classement : la barre montre l'écart avec le premier
function rankRow(r, { sub, best = r.total, me = r.userId === S.me.id, href = `#/joueur/${r.userId}`, live } = {}) {
  return h('a.rank-row' + (me ? '.me' : '') + (r.rank === 1 ? '.top1' : ''), { href },
    h('span.rk', r.rank), avatar(r.emoji, 36, r.userId),
    h('div', h('div.nm', h('b.ellip', me ? 'Toi' : r.name), move(r.move), sub ? h('span.sub.ellip', sub) : null), h('i.rk-bar', h('i', { style: { width: `${best > 0 ? Math.max(2, Math.min(100, (r.total / best) * 100)) : 2}%` } }))),
    h('div.tot', r.total, live ? h('small', `${pts(live)} direct`) : null));
}
const rows_ = (list, sub) => { const best = Math.max(1, ...list.map((x) => x.total)); return h('div.ranks', list.map((x) => rankRow(x, { best, sub: sub ? sub(x) : null, live: x.live }))); };
const de = (n) => (/^[aeiouyàâéèêëîïôöùûü]/i.test(n) ? `d'${n}` : `de ${n}`);
// La phrase qui résume ta place : « Tu es 6e, à 2 points de Tom. »
function headline(rows, day) {
  const i = rows.findIndex((x) => x.userId === S.me.id), me = rows[i];
  if (!me) return 'Classement';
  if (rows.length < 2) return 'Tu joues seul, pour l\'instant.';
  if (me.rank === 1) { const n = rows.find((x) => x.userId !== S.me.id), g = me.total - n.total; return g ? `Tu es en tête, ${plural(g, 'point')} devant ${n.name}.` : `Tu es en tête, à égalité avec ${n.name}.`; }
  const up = rows.slice(0, i).reverse().find((x) => x.total > me.total) || rows[i - 1], g = up.total - me.total;
  return `${day ? `Journée ${day} : tu` : 'Tu'} es ${nth(me.rank)}, ${g ? `à ${plural(g, 'point')} ${de(up.name)}` : `à égalité avec ${up.name}`}.`;
}

let scope = null, mode = 'points', dayFilter = null, page = 0;
// Depuis le bandeau « Ton duel » : ouvrir le classement sur le championnat des duels
export const showDuels = () => { scope = 'league'; mode = 'duels'; };

async function leaguePoints(refresh) {
  const lb = await api(`/leaderboard?league=${S.league}${dayFilter ? `&matchday=${dayFilter}` : ''}`);
  if (lb.liveNow) S.poll = refresh;
  const me = lb.rows.find((r) => r.userId === S.me.id);
  const done = S.state.matchdays.filter((d) => d.state !== 'todo' && Date.parse(d.first) < Date.now());
  const period = h('select.period', { 'aria-label': 'Période', onchange: (e) => { dayFilter = Number(e.target.value) || null; refresh(); } },
    h('option', { value: '' }, 'Saison'), done.slice().reverse().map((d) => h('option', { value: d.n, selected: d.n === dayFilter }, `Journée ${d.n}`)));
  const c = lb.coach, diff = c && me ? (dayFilter ? me.total : me.matchPts) - c.total : 0;
  const lastDone = done.filter((d) => d.state === 'done').pop(), L = lb.league;
  const detail = !dayFilter && lb.rows.some((r) => r.malusTaken || r.derbyWon || r.derbyLost);
  return { title: headline(lb.rows, dayFilter), period, node: h('div',
    rows_(lb.rows, (r) => (dayFilter ? null : plural(r.exact + r.upset, 'score exact', 'scores exacts'))),
    L.prize || L.forfeit ? h('a.stakes', { href: `#/clique/${S.league}` }, L.prize ? h('div', h('span', 'Pour le premier'), h('b', plain(L.prize))) : null, L.forfeit ? h('div', h('span', 'Pour le dernier'), h('b', plain(L.forfeit))) : null) : null,
    h('div.list.plain.mt', lastDone ? h('a.li', { href: `#/bilan/${dayFilter || lastDone.n}` }, h('b.grow', `Bilan de la journée ${dayFilter || lastDone.n}`), icon('next', 16)) : null,
      h('button.li', { type: 'button', onclick: () => shareInvite(currentLeague()) }, h('div.grow', h('b', 'Inviter un joueur'), lb.rows.length < 4 ? h('div.small.muted', 'Une clique devient vraiment drôle à partir de 4 joueurs') : null), icon('next', 16))),
    lb.titles && lb.titles.length ? [h('div.sect', h('h2', 'Les titres de la clique')), h('div.list.plain', lb.titles.map((t) => h('div.li', avatar(null, 32, t.userId), h('div.grow', h('b', t.label), h('div.small.muted', t.userId === S.me.id ? 'Toi' : t.name)), h('span.small.muted', `${t.value} ${t.unit}`))))] : null,
    c && me ? [h('div.sect', h('h2', 'Contre la machine')), h('div.li', avatar(null, 36), h('div.grow', h('b', `Le Coach, ${plural(c.total, 'point')}`), h('div.small.muted', diff > 0 ? `Tu bats l'algorithme de ${plural(diff, 'point')}` : diff < 0 ? `L'algorithme a ${plural(-diff, 'point')} d'avance` : 'Égalité parfaite')))] : null,
    detail ? h('details.more', h('summary', h('span', 'Pièges et derbys'), icon('down', 18)), h('table.t', h('thead', h('tr', h('th', 'Joueur'), h('th', 'Pièges subis'), h('th', 'Derbys'))),
      h('tbody', lb.rows.map((r) => h('tr' + (r.userId === S.me.id ? '.me' : ''), h('td', r.userId === S.me.id ? 'Toi' : r.name), h('td', r.malusTaken ? `−${r.malusTaken * lb.penalty}` : '0'), h('td', `${r.derbyWon || 0}V ${r.derbyLost || 0}D`)))))) : null) };
}

async function championship() {
  const d = await api(`/leagues/${S.league}/duels`);
  if (!d.rounds.length) return empty(null, 'Le championnat démarre à la prochaine journée', 'Chaque journée de Ligue 1, tu affrontes un membre de ta clique en duel : victoire 3 points, nul 1. Il faut être au moins deux.');
  const who = (x, r) => h('div.row.gap-s' + (r ? '' : ''), { style: { flex: 1, minWidth: 0, justifyContent: r ? 'flex-start' : 'flex-end', flexDirection: r ? 'row' : 'row-reverse' } }, avatar(x.emoji, 28, x.userId), h('span.ellip' + (x.userId === S.me.id ? '' : '.muted'), { style: { fontWeight: x.userId === S.me.id ? 700 : 500 } }, x.userId === S.me.id ? 'Toi' : x.name));
  return h('div',
    h('p.small.muted.mt', 'Chaque journée, un duel contre un membre de ta clique : celui qui marque le plus de points l\'emporte. Victoire 3 pts, nul 1.'),
    h('div.card.mt', { style: { padding: '6px 10px' } }, h('table.t', h('thead', h('tr', h('th', 'Championnat'), h('th', 'J'), h('th', 'V'), h('th', 'N'), h('th', 'D'), h('th', '+/−'), h('th', 'Pts'))),
      h('tbody', d.table.map((r) => h('tr' + (r.userId === S.me.id ? '.me' : ''), h('td', h('span.row.gap-s', h('b.num', r.rank), avatar(r.emoji, 24, r.userId), h('span.ellip', { style: { maxWidth: '110px' } }, r.name), r.streak >= 3 ? h('small.muted', `${r.streak} de suite`) : null)), h('td', r.p), h('td', r.w), h('td', r.d), h('td', r.l), h('td', pts(r.pf - r.pa)), h('td.strong', r.pts)))))),
    d.rounds.map((r) => [h('div.sect', h('h2', `Journée ${r.n}`), h('span.small.muted', r.state === 'next' ? `à venir · ${dm(r.first)}` : r.state === 'live' ? 'en cours' : 'terminée')),
      h('div.list', r.pairs.map((p) => { const mine = p.a.userId === S.me.id || p.b.userId === S.me.id; return h('div.li', { style: mine ? { background: 'color-mix(in srgb, var(--volt) 7%, transparent)' } : {} }, who(p.a, false), h('b.num', { style: { fontSize: '22px', minWidth: '64px', textAlign: 'center' } }, p.a.score == null ? 'vs' : sc(p.a.score, p.b.score)), who(p.b, true)); }))]));
}

async function globalBoard(refresh) {
  const bySub = (x) => plural(x.exact + x.upset, 'score exact', 'scores exacts');
  // « Tous les joueurs » porte toujours sur la saison : le filtre de période (dayFilter) ne vaut que pour « Ma clique »
  const g = await api(`/leaderboard?page=${page}`);
  const inPage = g.rows.some((r) => r.userId === S.me.id);
  return { title: g.me ? `Tu es ${nth(g.me.rank)} sur ${num(g.players)} joueurs.` : 'Tous les joueurs', node: h('div',
    !inPage && g.around && g.around.length ? [h('div.sect', h('h2', 'Autour de toi')), rows_(g.around, bySub)] : null,
    h('div.sect', h('h2', page ? `Places ${page * g.pageSize + 1} à ${page * g.pageSize + g.rows.length}` : 'Le top')),
    rows_(g.rows, bySub),
    h('div.row.gap.mt', page ? h('button.btn.sm.ghost.grow', { onclick: () => { page--; refresh(); } }, 'Précédents') : null, g.rows.length === g.pageSize && (page + 1) * g.pageSize < Math.min(g.players, 1000) ? h('button.btn.sm.ghost.grow', { onclick: () => { page++; refresh(); } }, 'Suivants') : null),
    h('p.tiny.muted.center.mt', 'Classement global : points de tes pronos, bonus et paris de saison. Pièges, derbys et duels ne comptent que dans ta clique.')) };
}

export async function board({ refresh }) {
  const lg = currentLeague();
  if (scope == null) scope = lg ? 'league' : 'global';
  if (!lg) scope = 'global';
  const v = scope === 'global' ? await globalBoard(refresh) : mode === 'duels' ? { title: 'Un duel par journée.', node: await championship() } : await leaguePoints(refresh);
  const tab = (k, label) => h('button' + ((scope === 'global' ? 'all' : mode) === k ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String((scope === 'global' ? 'all' : mode) === k), onclick: () => { if (k === 'all') { scope = 'global'; page = 0; } else { scope = 'league'; mode = k; } refresh(); } }, label);
  return h('div', appHead(() => { scope = 'league'; refresh(); }), h('h1.title', v.title),
    lg ? h('div.utabs', { role: 'tablist' }, tab('points', 'Points'), tab('duels', 'Duels'), tab('all', 'Tous'), h('span.grow'), v.period || null)
      : h('div.note', h('b', 'Crée ta clique pour le vrai classement'), h('p', 'Entre potes : duels chaque journée, pièges, derbys et Gazette.'), h('div.row.gap.mt', h('button.btn.sm.grow', { onclick: () => createLeagueSheet() }, 'Créer ma clique'), h('button.btn.sm.ghost.grow', { onclick: () => joinLeagueSheet() }, 'J\'ai un code'))),
    v.node);
}

// --- Bilan de la journée -----------------------------------------------------
export async function bilan({ args, refresh }) {
  const n = Number(args[0]) || S.state.currentMatchday;
  const r = await api(`/recap/${n}${leagueQ()}`).catch((e) => { if (e.status === 404) return null; throw e; });
  if (!r) return h('div', top('Bilan', { back: '#/classement' }), empty(null, 'Journée inconnue', 'Cette journée n\'existe pas dans le calendrier de la saison.', h('a.btn', { href: '#/classement' }, 'Voir le classement')));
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
  const d = r.duel, me = L && L.general.find((x) => x.userId === S.me.id);
  const gzBox = h('div');
  const paintGz = (text) => { const [head, ...rest] = String(text).split('\n'); gzBox.replaceChildren(h('div.gazette', h('div.kicker', h('span', 'La Gazette de la clique'), h('span', `Journée ${n}`)), h('div.head', head), rest.join('\n').trim())); };
  if (gz && gz.text) paintGz(gz.text);
  else if (gz && L && r.complete) gzBox.replaceChildren(h('div.card', h('h3', 'La Gazette de la clique'), h('p.small.muted.mt-s', gz.enabled ? 'Le journal de ta clique pour cette journée, rédigé par l\'IA : le héros, la dégringolade, le malus qui fait mal.' : 'Le journal de ta clique, rédigé par l\'IA après chaque journée. Il paraîtra dès que le coach IA sera activé sur le serveur.'),
    gz.enabled ? h('button.btn.block.mt', { onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'Rédaction en cours…'; try { paintGz((await api(`/leagues/${L.id}/gazette/${n}`, { method: 'POST' })).text); } catch (err) { fail(err); e.target.disabled = false; e.target.textContent = 'Faire paraître la Gazette'; } } }, 'Faire paraître la Gazette') : null));
  // L'affiche : ton gain en grand, une phrase, la clique, trois chiffres
  const mineDay = L && L.day.find((x) => x.userId === S.me.id), lead = L && L.day[0], bestDay = L ? Math.max(1, ...L.day.map((x) => x.total)) : 1;
  const second = L && L.day.find((x) => x.userId !== S.me.id);
  const say_ = !r.played && !md.myPreds ? 'Tu n\'avais pas joué cette journée.' : !L || L.day.length < 2 || !mineDay ? (r.complete ? 'Journée terminée.' : 'Journée en cours.')
    : mineDay.rank === 1 ? (second && second.total === mineDay.total ? `Premier, à égalité avec ${second.name}.` : 'Personne n\'a fait mieux dans ta clique.')
      : mineDay.rank === L.day.length ? `Dernier de la clique. ${lead.name} régale avec ${pts(lead.total)}.` : `${nth(mineDay.rank)} de la clique. ${lead.name} a fait mieux de ${plural(lead.total - mineDay.total, 'point')}.`;
  const best = st && st.best, fact = (v, l) => h('div', h('b', v), h('span', l));
  const facts = [st && st.finished ? fact(`${st.won}/${st.finished}`, 'bons pronos') : null, best && best.score ? fact(sc(best.home, best.away), `${S.teams.get(best.homeId).name} – ${S.teams.get(best.awayId).name}${best.score.replace('–', '-') === `${best.home}-${best.away}` ? ', score exact' : ', ton meilleur coup'}`) : null,
    d && d.state !== 'next' ? fact(sc(d.me, d.opp.score), `ton duel contre ${d.opp.name}`) : null].filter(Boolean);
  const gain = pts(r.gain) || '0';
  return h('div',
    h('section.poster',
      h('div.poster-top', h('a.icon-btn', { href: '#/classement', 'aria-label': 'Fermer' }, icon('x', 24)), h('span', { html: crestSvg(30) })),
      h('p.poster-k', `Journée ${n}${r.complete ? '' : ', en cours'}${L ? `, ${L.name}` : ''}`),
      h('div.poster-n', { style: { '--n': gain.length } }, gain),
      h('h1', say_),
      L && L.day.length > 1 ? h('ol.poster-l', L.day.slice(0, 8).map((x) => h('li' + (x.userId === S.me.id ? '.me' : ''), h('span.ellip', x.userId === S.me.id ? 'Toi' : x.name), h('i', h('i', { style: { width: `${Math.max(1, (x.total / bestDay) * 100)}%` } })), h('b', x.total)))) : null,
      facts.length ? h('div.poster-f', facts) : null,
      L ? h('button.poster-b', { type: 'button', onclick: () => shareCard(r, currentLeague()).catch(fail) }, 'Partager à la clique') : null),
    L ? null : h('div.note', h('p', 'Crée ou rejoins une clique pour voir le bilan entre potes.')),
    h('div.mt', gzBox),
    L ? [h('div.sect', h('h2', 'Le général aujourd\'hui'), me ? h('span.small.muted', `Tu es ${nth(me.rank)} sur ${L.general.length}`) : null), rows_(L.general),
      r.derbies && r.derbies.length ? [h('div.sect', h('h2', 'Les derbys')), h('div.list.plain', r.derbies.map((x) => h('div.li', badge(x.homeId, 26), badge(x.awayId, 26), h('span.grow', `Gagné par ${x.winners.map((id) => (L.day.find((u) => u.userId === id) || {}).name).join(', ')}`), h('span.small.muted', `${pts(x.stake)} / ${pts(-x.stake)}`))))] : null] : null,
    dayStatsBlock(st, r),
    h('div.sect', h('h2', 'Tous les joueurs')),
    h('div.tiles', { style: { gridTemplateColumns: '1fr 1fr' } }, tile(nth(r.global.rank), `au général sur ${num(r.global.players)}`), tile(r.global.dayRank ? nth(r.global.dayRank) : '–', `sur la journée, ${num(r.global.dayPlayers)} joueurs`)),
    r.coach && r.played ? h('p.small.muted.mt', `Le Coach, l'algorithme de l'app, a marqué ${plural(r.coach.total, 'point')} sur la journée.`) : null,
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
    h('div.tiles.four.mt-s', tile(r.upset, 'contre la cote', 'gold'), tile(r.diff, 'bons écarts'), tile(r.result, 'bons résultats'), tile(r.bonusHits, 'doublés réussis')),
    days.length ? [h('div.sect', h('h2', 'Points par journée')), h('div.card', h('div.bars', days.map(([n, v]) => h('i' + (v === Math.max(...days.map((d) => d[1])) ? '.on' : ''), { title: `J${n} : ${v} pts`, style: { height: Math.max(3, (Math.abs(v) / max) * 100) + '%' } }))), h('div.legend', h('span', `J${days[0][0]}`), h('span', `moyenne ${(days.reduce((s, d) => s + d[1], 0) / days.length).toFixed(1).replace('.', ',')} pts`), h('span', `J${days[days.length - 1][0]}`)))] : null,
    h('div.sect', h('h2', 'Derniers pronos')),
    p.recent.length ? h('div.list', p.recent.map((x) => h('a.li', { href: `#/match/${x.matchday}/${x.matchId}/clique` }, badge(x.homeId, 26), badge(x.awayId, 26),
      h('div.grow', h('div.small', `${S.teams.get(x.homeId).abbr} ${x.homeScore ?? '–'}-${x.awayScore ?? '–'} ${S.teams.get(x.awayId).abbr}`), h('div.tiny.muted', `J${x.matchday} · prono ${x.home}-${x.away}${x.bonus ? ' ×2' : ''}${x.malus ? ', piège' : ''}`)), x.points ? h('span.pick.' + KIND[x.points.kind].cls, x.points.pts ? h('b', pts(x.points.pts)) : 'Raté') : h('span.chip.live', 'direct'))))
      : h('div.card.muted.small', 'Ses pronos apparaissent ici après chaque coup d\'envoi.'));
}

// --- Duel : se comparer à un joueur -----------------------------------------------
function lines(series) {
  const W = 320, H = 130, n = series.length, max = Math.max(1, ...series.map((s) => Math.max(s.cumA, s.cumB)));
  const path = (k) => series.map((s, i) => `${i ? 'L' : 'M'}${(n > 1 ? (i / (n - 1)) * (W - 8) : 0) + 4} ${H - 6 - (s[k] / max) * (H - 14)}`).join(' ');
  return h('div', { role: 'img', 'aria-label': 'Évolution des points cumulés des deux joueurs', html: `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="none" style="display:block;height:130px"><path d="${path('cumB')}" fill="none" stroke="var(--cyan)" stroke-width="2.5" stroke-linejoin="round"/><path d="${path('cumA')}" fill="none" style="stroke:var(--volt)" stroke-width="2.5" stroke-linejoin="round"/></svg>` });
}
export async function duel({ args }) {
  const id = Number(args[0]);
  const d = await api(`/compare?a=${S.me.id}&b=${id}`);
  const who = (x, color) => h('div.center', { style: { flex: 1 } }, avatar(x.emoji, 56, x.userId), h('div', { style: { fontWeight: 700, marginTop: '6px' } }, x.userId === S.me.id ? 'Toi' : x.name), h('div', { style: { font: '900 extra-condensed 48px/1 var(--disp)', color } }, x.total), h('div.tiny.muted', `${nth(x.rank)} sur ${num(d.players)}`));
  const gap = d.a.total - d.b.total;
  const split = (label, a, b, c, cl) => h('div.card.mt-s', h('div.small.muted', label), h('div.prob.mt-s', a ? h('i.ph', { style: { flex: a } }, a) : null, c ? h('i.pd', { style: { flex: c } }, c) : null, b ? h('i.pa', { style: { flex: b } }, b) : null), h('div.legend', h('span', 'Toi'), h('span', cl), h('span', d.b.name)));
  return h('div',
    top('Duel', { back: true }),
    h('div.card', h('div.row', who(d.a, 'var(--volt-t)'), h('div.muted', { style: { font: '900 extra-condensed 26px var(--disp)' } }, 'VS'), who(d.b, 'var(--cyan)')),
      h('p.center.mt', gap > 0 ? `Tu as ${plural(gap, 'point')} d'avance.` : gap < 0 ? `${d.b.name} a ${plural(-gap, 'point')} d'avance.` : 'Égalité parfaite.')),
    d.series.length ? [h('div.sect', h('h2', 'La course aux points')), h('div.card', lines(d.series), h('div.legend', h('span', `J${d.series[0].n}`), h('span', `J${d.series[d.series.length - 1].n}`)))] : null,
    d.series.length ? split('Journées remportées', d.matchdayWins.a, d.matchdayWins.b, d.matchdayWins.draw, 'égalités') : null,
    d.matches.total ? split(`Sur les ${d.matches.total} matchs pronostiqués par vous deux`, d.matches.a, d.matches.b, d.matches.draw, 'mêmes points') : null,
    d.matches.total ? h('p.small.muted.center.mt-s', `Vous avez joué exactement le même score ${plural(d.matches.same, 'fois', 'fois')}.`) : null,
    h('div.tiles.mt', { style: { gridTemplateColumns: '1fr 1fr 1fr' } }, tile(sc(d.a.exact + d.a.upset, d.b.exact + d.b.upset), 'scores exacts'), tile(sc(d.a.bonusHits, d.b.bonusHits), 'matchs doublés réussis'), tile(sc(d.a.malusDealt, d.b.malusDealt), 'pièges réussis')),
    d.last.length ? [h('div.sect', h('h2', 'Derniers matchs en commun')), h('div.list', d.last.map((x) => h('a.li', { href: `#/match/${x.matchday}/${x.matchId}/clique` }, h('div.grow', h('div.small', `${S.teams.get(x.homeId).abbr} ${x.homeScore}-${x.awayScore} ${S.teams.get(x.awayId).abbr}`), h('div.tiny.muted', `J${x.matchday}`)),
      h('span.pick.' + KIND[x.a.kind].cls, h('b', `${x.a.home}-${x.a.away}`), pts(x.a.pts)), h('span.pick.' + KIND[x.b.kind].cls, h('b', `${x.b.home}-${x.b.away}`), pts(x.b.pts)))))] : null);
}
export { pointsChip, toast };
