// Statut, médailles et stats de journée : la carrière du joueur, à montrer aux potes.
import { S, api, h, icon, toast, fail, sheet, badge, tile, nth, num, pts } from './lib.js';
import { top } from './app.js';
import { shareMedal, shareDayStats } from './share.js';

// « 13 duels gagnés », « 2 scores exacts », « 5 journées de suite » : on accorde le nom et ses adjectifs, pas ce qui suit une préposition
const units = (n, unit) => { let stop = false; return `${num(n)} ${unit.split(' ').map((w) => { if (/^(de|sur|au|à|en)$/.test(w)) stop = true; return n > 1 && !stop && !/[sx]$/.test(w) ? w + 's' : w; }).join(' ')}`; };
const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

// La médaille : un disque métal selon le palier (bronze, argent, or, platine), grisé tant qu'elle n'est pas débloquée
export function medal(m, size = 72) {
  const cls = !m.tier ? 't0' : m.tiers.length === 1 || (typeof m.tiers === 'number' && m.tiers === 1) ? 't3' : 't' + m.tier;
  return h('span.medal.' + cls, { style: { '--sz': size + 'px' }, role: 'img', 'aria-label': `${m.name}${m.tier ? ` : ${m.tierName}` : ' : à débloquer'}` }, h('span', m.emoji));
}

function medalSheet(m, status) {
  sheet(m.name, () => [
    h('div.center', medal(m, 132), h('div.mt-s', m.tier ? h('span.chip.gold', m.tierName) : h('span.chip', 'À débloquer')), h('p.muted.mt-s', m.desc)),
    m.tiers.length > 1 || !m.tier ? h('div.card.mt', h('div.row.between.small', h('span.muted', m.best ? 'Ton record' : 'Ton compteur'), h('b', units(m.value, m.unit))),
      h('div.steps', m.tiers.map((t, i) => h('div' + (m.value >= t ? '.on' : ''), h('i'), h('b', num(t)), h('span', m.tiers.length === 1 ? 'Médaille' : ['Bronze', 'Argent', 'Or', 'Platine'][i])))),
      m.next ? h('p.small.muted.mt-s', `Encore ${units(Math.max(1, m.next - m.value), m.unit)} pour ${m.tier ? 'le palier suivant' : 'la décrocher'}.`) : h('p.small.mt-s', { style: { color: 'var(--gold)' } }, 'Tous les paliers sont débloqués. Respect.')) : null,
    m.at ? h('p.tiny.muted.center.mt-s', `Débloquée le ${day(m.at)}`) : null,
    m.tier ? h('button.btn.block.mt', { onclick: () => shareMedal(m, status).catch(fail) }, icon('share', 18), 'Partager ma médaille') : null,
  ]);
}

const cell = (m, status) => h('button.medal-cell' + (m.tier ? '' : '.off'), { type: 'button', onclick: () => medalSheet(m, status) }, medal(m, 68), h('b', m.name),
  m.tier ? h('span.tiny', { style: { color: 'var(--gold)' } }, m.tierName) : h('span.tiny.muted', `${num(Math.min(m.value, m.next))}/${num(m.next)}`),
  m.next ? h('i.prog', h('i', { style: { width: Math.min(100, (m.value / m.next) * 100) + '%' } })) : null);

function statusCard(st, streak) {
  const from = st.ladder[st.level - 1].at, to = st.next ? st.next.at : st.max;
  return h('div.card.hl.status',
    h('div.row.gap', h('span.status-emoji', st.emoji), h('div.grow', h('div.tiny.muted', `STATUT · NIVEAU ${st.level}/${st.levels}`), h('h2', st.name), h('div.small.muted', `${st.stars} étoile${st.stars > 1 ? 's' : ''} sur ${st.max}`))),
    h('i.prog.big', h('i', { style: { width: Math.min(100, ((st.stars - from) / Math.max(1, to - from)) * 100) + '%' } })),
    h('p.small.mt-s', st.next ? `Encore ${st.next.missing} étoile${st.next.missing > 1 ? 's' : ''} pour passer ${st.next.emoji} ${st.next.name}. Chaque palier de médaille vaut une étoile.` : 'Le sommet. Il ne reste qu\'à compléter la vitrine.'),
    h('div.ladder', st.ladder.map((s, i) => h('span' + (i < st.level ? '.on' : ''), { title: `${s.name} : ${s.at} étoiles` }, s.emoji))),
    streak > 1 ? h('p.small.mt-s', `🔥 Série en cours : ${streak} journées sans oublier un prono.`) : null);
}

export async function awardsPage() {
  const a = await api('/awards?peek=1');
  const got = a.medals.filter((m) => m.tier).sort((x, y) => (y.at || '').localeCompare(x.at || '')), todo = a.medals.filter((m) => !m.tier).sort((x, y) => y.value / y.next - x.value / x.next);
  const close = a.medals.filter((m) => m.next && m.value / m.next >= 0.5).sort((x, y) => y.value / y.next - x.value / x.next).slice(0, 3);
  return h('div',
    top('Statut et médailles', { back: '#/moi' }),
    statusCard(a.status, a.streakNow),
    close.length ? [h('div.sect', h('h2', 'Presque dans la poche')), h('div.list', close.map((m) => h('button.li', { type: 'button', onclick: () => medalSheet(m, a.status) }, medal({ ...m, tier: 0 }, 40),
      h('div.grow', h('div', m.name, m.tier ? h('span.tiny.muted', ` → ${['', 'Argent', 'Or', 'Platine'][m.tier] || 'palier suivant'}`) : null), h('div.tiny.muted', `${units(m.value, m.unit)} sur ${num(m.next)}`), h('i.prog', h('i', { style: { width: Math.min(100, (m.value / m.next) * 100) + '%' } }))), icon('next', 16))))] : null,
    h('div.sect', h('h2', 'Ma vitrine'), h('span.small.muted', `${got.length}/${a.medals.length}`)),
    got.length ? h('div.medals', got.map((m) => cell(m, a.status))) : h('div.card.muted.small', 'Ta première médaille tombe dès ton premier prono.'),
    todo.length ? [h('div.sect', h('h2', 'À débloquer')), h('div.medals', todo.map((m) => cell(m, a.status)))] : null,
    h('p.tiny.muted.center.mt', 'Les médailles se débloquent toutes seules, au fil de tes pronos, de tes duels et de tes soirées foot. Ta clique voit ta vitrine sur ton profil.'));
}

// Sur le profil d'un pote : son statut et ses plus belles médailles
export async function medalStrip(userId) {
  const b = await api(`/awards/of/${userId}`).catch(() => null);
  if (!b) return null;
  return h('div.card.mt', h('div.row.gap-s', h('span', { style: { fontSize: '26px' } }, b.status.emoji), h('div.grow', h('b', b.status.name), h('div.tiny.muted', `Niveau ${b.status.level} · ${b.status.stars} étoile${b.status.stars > 1 ? 's' : ''}`)),
    userId === S.me.id ? h('a.btn.sm.ghost', { href: '#/medailles' }, 'Ma vitrine') : null),
    b.medals.length ? h('div.row.gap-s.wrap.mt-s', b.medals.map((m) => h('span', { title: `${m.name} : ${m.tierName}` }, medal({ ...m, tiers: Array(m.tiers).fill(0) }, 40)))) : null);
}

// Les stats de ma journée (dans le bilan), avec la carte à partager
export function dayStatsBlock(st, r) {
  if (!st || !st.started) return null;
  const ok = (n) => n > 0;
  const tiles_ = [
    tile(`${st.won}/${st.finished}`, 'pronos gagnants', ok(st.won) ? 'volt' : ''),
    st.rate != null ? tile(`${st.rate} %`, 'de réussite') : null,
    tile(st.exact, st.exact > 1 ? 'scores exacts' : 'score exact', ok(st.exact) ? 'gold' : ''),
    tile(st.dared ? `${st.daring}/${st.dared}` : st.daring, st.dared ? 'paris osés réussis' : 'pari osé réussi'),
    tile(st.missed, st.missed > 1 ? 'pronos ratés' : 'prono raté'),
    tile(st.forgotten, st.forgotten > 1 ? 'pronos oubliés' : 'prono oublié', st.forgotten ? 'coral' : ''),
    st.duel ? tile(`${st.duel.won}/${st.duel.won + st.duel.lost + st.duel.draw}`, st.duel.won > 1 ? 'duels gagnés' : 'duel gagné') : null,
    st.wagers ? tile(`${st.wagers.won}/${st.wagers.won + st.wagers.lost + st.wagers.draw}`, 'paris de potes gagnés') : null,
    st.bonus ? tile(st.bonus, 'bonus ×2 réussi' + (st.bonus > 1 ? 's' : '')) : null,
    st.coached ? tile(st.coaching ? '✓' : '✗', 'coaching de mi-temps') : null,
    st.watched ? tile(st.watched, st.watched > 1 ? 'matchs regardés' : 'match regardé') : null,
    st.app && st.app.days ? tile(st.app.days, `jour${st.app.days > 1 ? 's' : ''} sur l'app`) : null,
  ].filter(Boolean);
  const b = st.best;
  return [h('div.sect', h('h2', 'Ma journée en chiffres'), st.rank && st.players ? h('span.small.muted', `${nth(st.rank)} sur ${num(st.players)}`) : null),
    st.title ? h('div.card.persona', h('span.persona-emoji', st.title.emoji), h('div.grow', h('div.tiny.muted', 'TON TITRE DE LA JOURNÉE'), h('h2', st.title.name), h('div.small.muted', st.title.why))) : null,
    h('div.tiles.mt-s', tiles_),
    b ? h('a.card.row.gap-s.mt-s', { href: `#/match/${st.matchday}/${b.matchId}/clique` }, h('span', '⭐'), badge(b.homeId, 24), badge(b.awayId, 24), h('div.grow', h('div.small', `Ton meilleur coup : ${S.teams.get(b.homeId).abbr} ${b.score} ${S.teams.get(b.awayId).abbr}`), h('div.tiny.muted', `prono ${b.home}-${b.away}${b.doubled ? ' ×2' : ''}${b.daring ? ' · prime d\'audace' : ''}${b.wild ? ' · score fou' : ''}`)), h('b', { style: { color: 'var(--volt)' } }, pts(b.pts))) : null,
    h('button.btn.block.mt', { onclick: () => shareDayStats(st, r).catch(fail) }, icon('share', 18), 'Partager mes stats de la journée')];
}

// À l'ouverture de l'app : on fête les médailles tombées depuis la dernière visite (au plus une fois par heure)
export async function celebrate() {
  try {
    const last = Number(sessionStorage.getItem('cb_awards') || 0);
    if (Date.now() - last < 3600e3) return;
    sessionStorage.setItem('cb_awards', String(Date.now()));
    const a = await api('/awards');
    if (!a.fresh || !a.fresh.length) return;
    sheet(a.fresh.length > 1 ? 'Nouvelles médailles !' : 'Nouvelle médaille !', (close) => [
      h('div.fresh', a.fresh.map((m) => h('div', medal(m, 96), h('b', m.name), h('span.small', { style: { color: 'var(--gold)' } }, m.tierName), h('span.tiny.muted', m.desc)))),
      h('p.center.small.muted.mt', `${a.status.emoji} ${a.status.name} · ${a.status.stars} étoile${a.status.stars > 1 ? 's' : ''}${a.status.next ? ` · encore ${a.status.next.missing} pour ${a.status.next.name}` : ''}`),
      h('div.row.gap.mt', h('button.btn.ghost.grow', { onclick: close }, 'Plus tard'), h('a.btn.grow', { href: '#/medailles', onclick: close }, 'Voir ma vitrine')),
    ]);
  } catch { /* pas grave : la vitrine reste accessible depuis l'onglet Moi */ }
}
