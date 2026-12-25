// Fiche de match : analyse pour décider, direct, compos, pronos de la clique.
import { weatherChip, tvLogo, S, api, h, icon, toast, fail, sheet, badge, avatar, seg, empty, hhmm, dayLabel, countdown, setServerTime, odd, pct, pts, nth, RES, KIND, leagueQ, leagueMembers, bar2, tile, go } from './lib.js';
import { top } from './app.js';
import { playerName, matchAbsences } from './players.js';
import { predictor, oddsRow, pointsChip } from './pronos.js';
import { wagerSheet, wagerChip } from './wagers.js';

const rec = (r) => `${r.w}V ${r.d}N ${r.l}D`;
const dec = (x, n = 2) => (x == null ? '–' : x.toFixed(n).replace('.', ','));
const tname = (id) => S.teams.get(id).name;

function formRow(g) {
  const [l, cls] = RES[g.res];
  return h('div.row.gap-s', { style: { padding: '5px 0' } }, h('span.form', h('i.' + cls, l)), badge(g.oppId, 22), h('span.small.grow.ellip', `${g.home ? 'vs' : 'à'} ${tname(g.oppId)}`), h('b.num', `${g.gf}-${g.ga}`));
}

function analyse(m, pv, pred) {
  const P = pv.model.p, K = pv.market;
  const prob = (p, cls = '') => h('div.prob' + cls, h('i.ph', { style: { width: p.home * 100 + '%' } }, cls ? '' : pct(p.home)), h('i.pd', { style: { width: p.draw * 100 + '%' } }, cls ? '' : pct(p.draw)), h('i.pa', { style: { width: p.away * 100 + '%' } }, cls ? '' : pct(p.away)));
  const H = pv.home, A = pv.away;
  const best = pv.model.picks[0];
  return h('div',
    h('div.sect', h('h2', 'Qui va gagner ?')),
    h('div.card', prob(P), h('div.legend', h('span', tname(m.homeId)), h('span', 'Nul'), h('span', tname(m.awayId))),
      K ? h('div.mt', h('div.tiny.muted', { style: { marginBottom: '4px' } }, `Ce que disent les cotes : ${pct(K.home)} · ${pct(K.draw)} · ${pct(K.away)}`), prob(K, '.thin')) : null,
      h('p.tiny.muted.mt-s', 'Modèle Cliquebet : forces d\'attaque et de défense à domicile et à l\'extérieur, calculées sur la saison en cours.')),
    h('div.sect', h('h2', 'Les pronos qui rapportent')),
    h('div.card', h('div.picks', pv.model.picks.map((p, i) => h('button' + (i === 0 ? '.best' : ''), { 'aria-label': `Prono ${p.h}-${p.a}, ${dec(p.ep)} point attendu`, onclick: () => { if (pred) { pred.apply(p.h, p.a); toast(`Prono ${p.h}-${p.a} posé`, 'ok'); } else toast('Le match a commencé : prono verrouillé.'); } },
      h('b', `${p.h}-${p.a}`), h('span', `${dec(p.ep)} pt attendu`), h('span', `${pct(p.p)} de chance`)))),
      h('p.tiny.muted.mt-s', `Points attendus en moyenne avec le barème (1, 2, 3, 5). Le ${best.h}-${best.a} rapporte le plus en moyenne : même raté, il prend souvent le bon résultat ou le bon écart. Touche un score pour le poser.`)),
    pv.insights.length ? [h('div.sect', h('h2', 'À savoir')), h('div.card', pv.insights.map((i) => h('div.insight.' + i.tone, h('i'), h('span', i.text))))] : null,
    h('div.sect', h('h2', 'Face à face des chiffres')),
    h('div.card',
      h('div.row.between.small', h('b', { style: { color: 'var(--volt)' } }, `${tname(m.homeId)} · ${nth(H.rank)}`), h('b', { style: { color: 'var(--cyan)' } }, `${nth(A.rank)} · ${tname(m.awayId)}`)),
      bar2('Points par match', H.overall.ppg, A.overall.ppg, dec),
      bar2('Buts marqués / match', H.avg.gf, A.avg.gf, dec), bar2('Buts encaissés / match', H.avg.ga, A.avg.ga, dec, 'low'),
      bar2('xG estimé pour', H.avg.xgf, A.avg.xgf, dec), bar2('xG estimé contre', H.avg.xga, A.avg.xga, dec, 'low'),
      bar2('Tirs / match', H.avg.shots, A.avg.shots, (x) => dec(x, 1)), bar2('Tirs cadrés / match', H.avg.sot, A.avg.sot, (x) => dec(x, 1)),
      bar2('Possession', H.avg.poss, A.avg.poss, (x) => `${Math.round(x)} %`), bar2('Matchs sans encaisser', H.pct.cleanSheet, A.pct.cleanSheet, (x) => `${x} %`),
      h('p.tiny.muted.mt-s', 'xG estimé par l\'app à partir des tirs et tirs cadrés (pas l\'xG officiel d\'un fournisseur).')),
    h('div.sect', h('h2', 'Domicile / extérieur')),
    h('div.tiles', { style: { gridTemplateColumns: '1fr 1fr' } },
      h('div.tile', h('b', `${H.home.winPct} %`), h('span', `${tname(m.homeId)} à domicile`), h('span', `${rec(H.home)} · ${H.home.gf}-${H.home.ga}`)),
      h('div.tile', h('b', `${A.away.winPct} %`), h('span', `${tname(m.awayId)} à l'extérieur`), h('span', `${rec(A.away)} · ${A.away.gf}-${A.away.ga}`))),
    h('div.sect', h('h2', 'Forme')),
    h('div.card', h('div.lineup', h('div', h('div.tiny.muted', '5 derniers matchs'), H.form.slice().reverse().map(formRow)), h('div', h('div.tiny.muted', '5 derniers matchs'), A.form.slice().reverse().map(formRow))),
      h('div.lineup.mt', h('div', h('div.tiny.muted', '5 derniers à domicile'), H.venueForm.slice().reverse().map(formRow)), h('div', h('div.tiny.muted', '5 derniers à l\'extérieur'), A.venueForm.slice().reverse().map(formRow)))),
    h('div.sect', h('h2', 'Contre qui ils gagnent')),
    h('div.card', h('table.t', h('thead', h('tr', h('th', 'Victoires contre'), h('th', S.teams.get(m.homeId).abbr), h('th', S.teams.get(m.awayId).abbr))),
      h('tbody', [['top', 'Top 6'], ['mid', 'Milieu de tableau'], ['bottom', '6 derniers']].map(([k, label]) => h('tr', h('td', label), h('td', H.vs[k].p ? [h('b', `${H.vs[k].winPct} %`), h('div.tiny.muted', rec(H.vs[k]))] : '–'), h('td', A.vs[k].p ? [h('b', `${A.vs[k].winPct} %`), h('div.tiny.muted', rec(A.vs[k]))] : '–')))))),
    h('div.sect', h('h2', 'Buts attendus')),
    h('div.tiles.four', tile(dec(pv.model.lambdaHome), `buts ${S.teams.get(m.homeId).abbr}`), tile(dec(pv.model.lambdaAway), `buts ${S.teams.get(m.awayId).abbr}`), tile(pct(pv.model.over25), '+ de 2,5 buts'), tile(pct(pv.model.btts), 'les 2 marquent')),
    h('div.card.mt-s', h('div.tiny.muted', 'Scores les plus probables'), h('div.row.gap-s.wrap.mt-s', pv.model.topScores.map((s) => h('span.pick', h('b', `${s.h}-${s.a}`), pct(s.p))))),
    m.started ? null : matchAbsences(m.homeId, m.awayId), // Infirmerie et absents des deux équipes (public/js/players.js)
    pv.h2h.games.length ? [h('div.sect', h('h2', 'Confrontations récentes')), h('div.card', h('div.small.muted', `${pv.h2h.summary.home} victoire(s) ${tname(m.homeId)} · ${pv.h2h.summary.draw} nul(s) · ${pv.h2h.summary.away} victoire(s) ${tname(m.awayId)}`),
      pv.h2h.games.map((g) => h('div.row.between.small', { style: { padding: '6px 0', borderTop: '1px solid var(--line)', marginTop: '6px' } }, h('span.muted', new Date(g.date).getFullYear()), h('span', `${tname(g.homeIsHome ? m.homeId : m.awayId)} ${g.hs}-${g.as} ${tname(g.homeIsHome ? m.awayId : m.homeId)}`))))] : null, // g.homeIsHome : l'équipe qui reçoit aujourd'hui recevait aussi ce jour-là
    h('button.btn.block.ghost.mt', { onclick: () => { try { sessionStorage.setItem('cb_coach', JSON.stringify({ matchId: m.id, matchday: m.matchday, q: `Analyse ${tname(m.homeId)} – ${tname(m.awayId)} : quel prono me conseilles-tu, et où poser mon bonus ×2 ?` })); } catch { /* ignore */ } go('#/coach'); } }, icon('spark', 18), 'Demander l\'avis du Scout IA'),
    h('div.row.gap.mt', h('a.btn.sm.line.grow', { href: `#/equipe/${m.homeId}` }, `Fiche ${S.teams.get(m.homeId).abbr}`), h('a.btn.sm.line.grow', { href: `#/equipe/${m.awayId}` }, `Fiche ${S.teams.get(m.awayId).abbr}`)));
}

const EV = { goal: '⚽', pen: '⚽', og: '⚽', penmiss: '❌', yellow: '🟨', red: '🟥', sub: '🔁', var: '📺' };
const EVL = { pen: 'sur penalty', og: 'contre son camp', penmiss: 'penalty manqué' };
const minuteOf = (s) => { const m = /(\d+)(?:'?\+(\d+))?/.exec(String(s || '')); return m ? Number(m[1]) + (Number(m[2]) || 0) : null; };
const open_ = new Set(); // fils « minute par minute » dépliés (conservé entre deux rafraîchissements)

// Coaching de mi-temps : une fois par journée, changer son prono pendant la pause
export function coachingSheet(m, data, after) {
  const cur = { h: m.homeScore || 0, a: m.awayScore || 0 };
  let ph = Math.max(m.mine.home, cur.h), pa = Math.max(m.mine.away, cur.a);
  sheet('Coaching de mi-temps', (close) => {
    const out = h('div.ht-score');
    const go_ = h('button.btn.block', { type: 'button' });
    const step = (get, set, min, label) => h('div.ht-step', h('button', { type: 'button', 'aria-label': `Un but de moins pour ${label}`, onclick: () => { if (get() > min) { set(get() - 1); paint(); } } }, '−'), h('b', { 'aria-live': 'polite' }, String(get())), h('button', { type: 'button', 'aria-label': `Un but de plus pour ${label}`, onclick: () => { if (get() < 15) { set(get() + 1); paint(); } } }, '+'));
    const paint = () => {
      out.replaceChildren(
        h('div', badge(m.homeId, 40), h('span.small', S.teams.get(m.homeId).abbr), step(() => ph, (v) => { ph = v; }, cur.h, tname(m.homeId))),
        h('div', badge(m.awayId, 40), h('span.small', S.teams.get(m.awayId).abbr), step(() => pa, (v) => { pa = v; }, cur.a, tname(m.awayId))));
      const same = ph === m.mine.home && pa === m.mine.away;
      go_.disabled = same;
      go_.textContent = same ? 'Choisis un autre score' : `Changer pour ${ph}-${pa}`;
    };
    go_.onclick = async () => {
      go_.disabled = true;
      try { await api(`/predictions/${m.id}/halftime`, { method: 'PUT', body: { home: ph, away: pa } }); close(); toast(`Coaching joué : ton prono devient ${ph}-${pa}`, 'ok'); after(); } catch (e) { fail(e); paint(); }
    };
    paint();
    return [
      h('p.muted', `${tname(m.homeId)} ${cur.h}-${cur.a} ${tname(m.awayId)} à la pause. Ton prono actuel : ${m.mine.home}-${m.mine.away}.`), out, go_,
      h('ul.small.muted.rules', h('li', 'Un seul coaching par journée, sur un seul match : choisis bien.'), h('li', 'Possible uniquement pendant la mi-temps, jusqu\'à la reprise.'), h('li', `Score exact : 3 points au plus${m.mine.bonus ? ' (6 avec ton bonus ×2, qui reste posé)' : ''}, jamais les 5 points « contre la cote ».`), h('li', 'Ta clique est prévenue du changement.'))];
  });
}

// Synchro télé : la télé a du retard sur les données. On cale l'app dessus, à la seconde, pour ne jamais être spoilé.
const secs = (n) => (n >= 60 ? `${Math.floor(n / 60)} min ${String(n % 60).padStart(2, '0')}` : `${n} s`);
export function tvSyncSheet(m, d, after) {
  let delay = d.sync.delay, half = d.sync.half || 1;
  sheet('Synchro télé', (close) => {
    const cur = h('div.sync-now', { 'aria-live': 'polite' });
    const halves = h('div');
    const im = h('input', { type: 'number', inputMode: 'numeric', min: 0, max: 130, placeholder: 'min', 'aria-label': 'Minute affichée sur la télé' });
    const is = h('input', { type: 'number', inputMode: 'numeric', min: 0, max: 59, placeholder: 'sec', 'aria-label': 'Seconde affichée sur la télé' });
    const set = async (v) => { try { delay = (await api('/tvsync', { method: 'PUT', body: { delay: Math.max(0, Math.min(d.sync.max, v)) } })).delay; S.me.tvDelay = delay; paint(); after(); } catch (e) { fail(e); } };
    const paint = () => {
      cur.replaceChildren(h('b', delay ? `Retard réglé : ${secs(delay)}` : 'Aucun retard réglé'), h('span.small.muted', delay ? 'Score, buts, fil du match et notifications arrivent avec ce retard.' : 'L\'app affiche tout dès que l\'info arrive.'));
      halves.replaceChildren(seg([[1, '1re période'], [2, '2e période']], half, (v) => { half = v; paint(); }));
    };
    const go_ = h('button.btn.block', { type: 'button', onclick: async () => {
      go_.disabled = true;
      try {
        const r = await api(`/match/${m.id}/tvsync`, { method: 'POST', body: { min: Number(im.value), sec: Number(is.value || 0), half } });
        delay = r.delay; S.me.tvDelay = delay; paint(); after();
        toast(r.ahead ? 'Ta télé est à l\'heure : aucun retard à régler.' : `Calé : ta télé a ${secs(r.delay)} de retard.`, 'ok');
      } catch (e) { fail(e); }
      go_.disabled = false;
    } }, 'Caler sur ma télé maintenant');
    paint();
    return [
      h('p.muted', 'Box, streaming, satellite : ta télé a souvent quelques secondes de retard sur le terrain. Cale l\'app dessus et plus rien n\'arrive avant l\'image : ni le score, ni les buts, ni les notifications.'),
      cur,
      ...(m.status === 'live' && !d.sync.paused ? [h('div.sect', h('h2', 'Caler à la seconde')),
        h('p.small.muted', 'Regarde le chrono de ta télé, tape un temps qu\'il va bientôt afficher, et valide pile quand il s\'affiche.'),
        h('div.sync-clock', im, h('b', ':'), is), halves, go_,
        d.sync.exact ? null : h('p.tiny.muted.mt-s', 'L\'heure exacte du coup d\'envoi n\'est pas encore connue : le calage sera approximatif, affine avec les boutons ci-dessous.')]
        : [h('p.small.muted.mt', m.status === 'live' ? 'C\'est la mi-temps : le calage à la seconde reviendra à la reprise. Tu peux régler le retard à la main.' : 'Le calage à la seconde se fait pendant le match. En attendant, règle le retard à la main.')]),
      h('div.sect', h('h2', 'Ajuster à la main')),
      h('div.row.gap-s.wrap', [[-5, '−5 s'], [-1, '−1 s'], [1, '+1 s'], [5, '+5 s']].map(([n, l]) => h('button.btn.sm.ghost', { type: 'button', onclick: () => set(delay + n) }, l)), h('span.grow'),
        [15, 30, 45, 60].map((n) => h('button.btn.sm.ghost', { type: 'button', onclick: () => set(n) }, `${n} s`))),
      h('button.btn.block.ghost.mt', { type: 'button', onclick: async () => { await set(0); close(); } }, 'Aucun retard : tout afficher en temps réel'),
      h('ul.small.muted.rules', h('li', 'Le réglage est gardé pour tous tes matchs : ta télé a le même retard d\'un soir à l\'autre.'), h('li', 'Le verrouillage des pronos reste au coup d\'envoi réel, pour tout le monde.'),
        h('li', 'Le classement en direct de la clique n\'est pas retardé : évite-le si tu veux zéro indice.')),
    ];
  });
}

// Je regarde le match : on pointe (télé, stade, bar), la clique voit qui est devant
function watchBar(m, d, members, refresh) {
  const w = d.watch;
  if (!w) return null;
  const live = m.status === 'live';
  const modes = w.modes || {};
  const who = w.mates.map((x) => ({ ...x, u: members.get(x.userId) || { name: 'Un pote', emoji: '👤' } }));
  const pick = async (mode) => { try { await api(`/match/${m.id}/watch`, { method: 'POST', body: { mode } }); toast(`Pointé ${modes[mode] ? modes[mode][1] : ''}. Bon match !`, 'ok'); refresh(); } catch (e) { fail(e); } };
  const others = w.total - (w.me ? 1 : 0) - who.length;
  const crowd = who.length || others > 0 ? h('div.row.gap-s.wrap.mt-s', who.slice(0, 6).map((x) => h('span.chip', avatar(x.u.emoji, 18, x.userId), ` ${x.u.name} ${modes[x.mode] ? modes[x.mode][0] : ''}${x.synced ? ' ✓' : ''}`)),
    others > 0 ? h('span.small.muted', `${who.length ? '+ ' : ''}${others} joueur${others > 1 ? 's' : ''} devant ce match`) : null) : null;
  if (!live) return w.me || who.length ? h('div.card.watch', h('div.small', w.me ? `Tu as regardé ce match ${modes[w.me.mode] ? modes[w.me.mode][1] : ''}.` : 'Ils ont regardé ce match :'), crowd) : null;
  return h('div.card.watch' + (w.me ? '.on' : ''),
    w.me ? h('div.row.gap-s', h('span', { style: { fontSize: '22px' } }, modes[w.me.mode] ? modes[w.me.mode][0] : '👀'), h('div.grow', h('b', `Tu regardes le match ${modes[w.me.mode] ? modes[w.me.mode][1] : ''}`), h('div.tiny.muted', w.me.synced ? 'Présence vérifiée par la synchro télé ✓' : 'Cale la synchro télé pour vérifier ta présence.')),
      h('button.btn.sm.ghost', { type: 'button', onclick: async () => { try { await api(`/match/${m.id}/watch`, { method: 'DELETE' }); refresh(); } catch (e) { fail(e); } } }, 'Je décroche'))
      : [h('div.row.gap-s', h('b.grow', '👀 Tu regardes le match ?'), h('span.tiny.muted', 'ta clique le verra')),
        h('div.row.gap-s.mt-s', Object.entries(modes).map(([k, [e, l]]) => h('button.btn.sm.grow', { type: 'button', onclick: () => pick(k) }, `${e} ${l.replace(/^(devant la|au) /, '').replace(/^./, (c) => c.toUpperCase())}`)))],
    crowd,
    h('button.sync-btn', { type: 'button', onclick: () => tvSyncSheet(m, d, refresh) }, h('span', '📺'), h('span.grow', h('b', 'Synchro télé'), h('small', d.sync.delay ? `Retard réglé : ${secs(d.sync.delay)} · zéro spoiler` : 'Ta télé est en retard ? Cale l\'app dessus : zéro spoiler')), icon('next', 16)));
}

// Où en est mon prono, et ce qu'il me faut
function myLive(m, data, refresh) {
  const me = m.mine;
  if (!me) return h('div.card.livecard', h('b', 'Pas de prono sur ce match'), h('p.small.muted.mt-s', 'Tu regardes en spectateur : aucun point en jeu pour toi ici.'));
  const sh = m.homeScore, sa = m.awayScore, live = m.status === 'live';
  let need = null;
  if (sh != null && live) {
    const dh = me.home - sh, da = me.away - sa;
    const g = (n, id) => `${n} but${n > 1 ? 's' : ''} ${S.teams.get(id).abbr}`;
    if (dh === 0 && da === 0) need = 'Score exact pour l\'instant. Il ne faut plus que ça bouge.';
    else if (dh >= 0 && da >= 0) need = `Pour le score exact : encore ${[dh ? g(dh, m.homeId) : null, da ? g(da, m.awayId) : null].filter(Boolean).join(' et ')}.`;
    else {
      const want = Math.sign(me.home - me.away), now_ = Math.sign(sh - sa);
      const side = want > 0 ? `une victoire ${S.teams.get(m.homeId).abbr}` : want < 0 ? `une victoire ${S.teams.get(m.awayId).abbr}` : 'un match nul';
      need = `Le score exact n'est plus possible. ${want === now_ ? `Le bon résultat tient tant que ça reste ${side}.` : `Il te faut ${side} pour sauver 1 point.`}`;
    }
  }
  const j = data.jokers || {};
  const canCoach = m.halftime && j.halftimeMax > 0 && !j.halftimeUsed;
  return h('div.card.livecard',
    h('div.row.gap-s.wrap', h('span.tiny.muted', 'TON PRONO'), h('span.pick', h('b', `${me.home}-${me.away}`), me.bonus ? h('span', { style: { color: 'var(--volt)' } }, '×2') : null, me.malus ? '💣' : null),
      me.ht ? h('span.chip.cyan', `🔄 changé à la pause (avant : ${me.ht.home}-${me.ht.away})`) : null, h('span.grow'), me.points ? pointsChip(me.points) : null),
    need ? h('p.small.mt-s', need) : null,
    canCoach ? h('button.btn.block.mt', { onclick: () => coachingSheet(m, data, refresh) }, '🔄 Coaching de mi-temps : changer mon prono')
      : m.halftime && j.halftimeUsed ? h('p.tiny.muted.mt-s', j.halftimeUsed === m.id ? 'Ton coaching de la journée a été joué sur ce match.' : 'Ton coaching de la journée est déjà utilisé sur un autre match.') : null);
}

// La clique en direct : qui prend quoi si ça se termine comme ça
function cliqueLive(m, members, href) {
  if (!S.league || m.homeScore == null) return null;
  const rows = [m.mine ? { ...m.mine, userId: S.me.id, me: true } : null, ...m.others].filter(Boolean)
    .map((o) => ({ ...o, u: o.me ? { name: 'Toi', emoji: S.me.emoji } : members.get(o.userId) || { name: 'Joueur' }, p: o.points ? o.points.pts : 0 }))
    .sort((x, y) => y.p - x.p || x.u.name.localeCompare(y.u.name, 'fr'));
  if (rows.length < 2) return null;
  return [h('div.sect', h('h2', m.status === 'live' ? 'La clique, si ça se termine comme ça' : 'La clique sur ce match'), h('a.small', { href }, 'Détails')),
    h('div.card.livelist', rows.slice(0, 8).map((o) => h('div.row.gap-s' + (o.me ? '.me' : ''), avatar(o.u.emoji, 28, o.userId), h('span.grow.ellip', o.u.name), o.ht ? h('span.tiny.muted', '🔄') : null,
      h('span.pick', h('b', `${o.home}-${o.away}`), o.bonus ? h('span', { style: { color: 'var(--volt)' } }, '×2') : null, o.malus ? '💣' : null), h('b.num.lp' + (o.p ? '' : '.zero'), o.p ? `+${o.p}` : '0'))),
      rows.length > 8 ? h('a.tiny.muted', { href }, `et ${rows.length - 8} autre${rows.length - 8 > 1 ? 's' : ''}`) : null)];
}

function direct(m, d, data, members, refresh) {
  if (!m.started) return empty('⏱️', 'Le direct démarre au coup d\'envoi', `${dayLabel(m.kickoff)} à ${hhmm(m.kickoff)}. Score, temps de jeu, buts, cartons, changements, statistiques et fil minute par minute s'afficheront ici. Tu reçois une notification à chaque but si tu les as activées.`);
  const live = m.status === 'live';
  const hn = S.teams.get(m.homeId).abbr, an = S.teams.get(m.awayId).abbr;
  // Bandeau du direct : temps de jeu, période, score à la pause, frise des buts
  const minute = m.clock === 'MT' ? 45 : minuteOf(m.clock);
  const phase = m.clock === 'MT' ? 'Mi-temps' : m.clock === 'Interrompu' ? 'Jeu interrompu' : d.phase === 'h2' ? '2e période' : d.phase === 'h1' ? '1re période' : live ? 'En direct' : 'Terminé';
  const marks = d.events.filter((e) => ['goal', 'pen', 'og', 'red'].includes(e.kind)).map((e) => ({ ...e, at: minuteOf(e.min) })).filter((e) => e.at != null);
  const strip = h('div.card.livestrip' + (live ? '.on' : ''),
    h('div.row.gap-s', live ? h('span.chip.live', m.clock || 'En direct') : h('span.chip', 'Terminé'), h('b', phase), d.sync && d.sync.active ? h('span.chip.cyan', { title: 'Affichage retardé pour coller à ta télé' }, `📺 −${secs(d.sync.delay)}`) : null, h('span.grow'),
      d.ht ? h('span.small.muted', `Mi-temps ${d.ht.h}-${d.ht.a}`) : null, d.added && (d.phase === 'h2' ? d.added.second : d.added.first) && live ? h('span.chip.amber', `+${d.phase === 'h2' ? d.added.second : d.added.first} min`) : null),
    h('div.track', { role: 'img', 'aria-label': live && minute != null ? `${minute}e minute de jeu` : 'Frise du match' },
      h('i.fill', { style: { width: (live ? Math.min(100, ((minute || 0) / 90) * 100) : 100) + '%' } }), h('i.half'),
      marks.map((e) => h('span.mk.' + (e.side === 'h' ? 'h' : 'a') + (e.kind === 'red' ? '.red' : ''), { style: { left: Math.min(98, (e.at / 90) * 100) + '%' }, title: `${e.min} ${e.player}` }, e.kind === 'red' ? '' : '⚽'))),
    h('div.row.between.tiny.muted', h('span', `${hn} en haut`), h('span', '45\''), h('span', `${an} en bas`)));
  const ev = (e) => {
    if (e.kind === 'ht' || e.kind === 'ft') return h('div.ev.sep', h('span'), h('span.min', e.kind === 'ht' ? 'Mi-temps' : 'Fin du match'), h('span'));
    const txt = h('div.' + (e.side === 'h' ? 'h' : 'a'), `${EV[e.kind] || '•'} ${e.player || ''}`, e.kind === 'sub' && e.other ? h('small', `sort : ${e.other}`) : e.other ? h('small', `passe : ${e.other}`) : EVL[e.kind] ? h('small', EVL[e.kind]) : null);
    return h('div.ev' + (['goal', 'pen', 'og'].includes(e.kind) ? '.goal' : ''), e.side === 'h' ? txt : h('span'), h('span.min', e.min || ''), e.side === 'h' ? h('span') : txt);
  };
  const yt = d.highlights && (d.highlights.match(/[?&]v=([\w-]{6,})/) || d.highlights.match(/youtu\.be\/([\w-]{6,})/));
  const st = d.stats;
  // Momentum : barres vers le haut quand l'équipe à domicile pousse, vers le bas pour l'équipe à l'extérieur
  const M = d.momentum && d.momentum.values.some((v) => v) ? d.momentum : null;
  const span = M ? Math.max(90, M.values.length * M.step) : 90;
  const recent = M ? M.values.slice(-3).reduce((x, y) => x + y, 0) / Math.min(3, M.values.length) : 0;
  const trend = !M ? null : Math.abs(recent) < 15 ? 'Match équilibré sur les dernières minutes.' : `${tname(recent > 0 ? m.homeId : m.awayId)} ${Math.abs(recent) > 55 ? 'met une grosse pression' : 'a la main'} ${live ? 'depuis une dizaine de minutes' : 'en fin de match'}.`;
  const all = open_.has(m.id);
  const feed = (d.feed || []).slice().reverse();
  const stat = (label, k, f, better) => (st.h[k] != null && st.a[k] != null ? bar2(label, st.h[k], st.a[k], f, better) : null);
  return h('div',
    strip, watchBar(m, d, members, refresh), myLive(m, data, refresh), cliqueLive(m, members, `#/match/${m.matchday}/${m.id}/clique`),
    d.highlights ? [h('div.sect', h('h2', 'Le résumé vidéo')), yt ? h('div', { style: { position: 'relative', paddingTop: '56.25%', borderRadius: '16px', overflow: 'hidden' } }, h('iframe', { src: `https://www.youtube-nocookie.com/embed/${yt[1]}`, title: 'Résumé du match', allowFullscreen: true, loading: 'lazy', style: { position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 } })) : null,
      h('a.btn.block.ghost.mt-s', { href: d.highlights, target: '_blank', rel: 'noopener' }, icon('play', 16), 'Ouvrir le résumé')]
      : d.highlightsSearch ? h('a.btn.block.ghost.mt', { href: d.highlightsSearch, target: '_blank', rel: 'noopener' }, icon('play', 16), 'Chercher le résumé sur YouTube') : null,
    h('div.sect', h('h2', 'Le film du match')),
    d.events.length ? h('div.card', d.events.map(ev)) : m.goals.length ? h('div.card', m.goals.map((g) => ev({ kind: g.og ? 'og' : g.pen ? 'pen' : 'goal', min: g.min, side: g.side, player: g.player })))
      : h('div.card.muted.small', live ? 'Rien à signaler pour l\'instant.' : 'Pas d\'événement détaillé pour ce match.'),
    M ? [h('div.sect', h('h2', 'Momentum'), h('span.small.muted', live ? 'en direct' : 'qui a poussé, et quand')),
      h('div.card', trend ? h('p.small', { style: { marginBottom: '10px' } }, trend) : null,
        h('div.momentum', { role: 'img', 'aria-label': `Momentum du match par tranches de ${M.step} minutes. Valeurs positives pour ${hn}, négatives pour ${an} : ${M.values.join(', ')}` },
          h('div.mbars', { style: { width: Math.min(100, ((M.values.length * M.step) / span) * 100) + '%' } }, M.values.map((v) => h('span', h('i.' + (v >= 0 ? 'h' : 'a'), { style: { height: Math.max(1.5, Math.abs(v) * 0.42) + '%' } })))),
          h('i.axis'), h('i.mid', { style: { left: (45 / span) * 100 + '%' } }),
          marks.map((e) => h('span.mk.' + (e.side === 'h' ? 'h' : 'a') + (e.kind === 'red' ? '.red' : ''), { style: { left: Math.min(97, (e.at / span) * 100) + '%' } }, e.kind === 'red' ? '' : '⚽'))),
        h('div.row.between.tiny.muted.mt-s', h('span', { style: { color: 'var(--volt)' } }, `▲ ${hn} pousse`), h('span', 'mi-temps'), h('span', { style: { color: 'var(--cyan)' } }, `▼ ${an} pousse`)),
        h('p.tiny.muted.mt-s', 'Calculé par l\'app à partir des tirs, tirs cadrés, corners et hors-jeu de chaque équipe. L\'effet d\'une action s\'estompe en quelques minutes.'))] : null,
    st ? [h('div.sect', h('h2', 'Statistiques'), live ? h('span.small.muted', 'en direct') : null), h('div.card',
      h('div.row.between.small', h('b', { style: { color: 'var(--volt)' } }, hn), h('b', { style: { color: 'var(--cyan)' } }, an)),
      stat('Possession', 'poss', (x) => `${Math.round(x)} %`), stat('Tirs', 'shots'), stat('Tirs cadrés', 'sot'), stat('Tirs contrés', 'blocked'), stat('Corners', 'corners'), stat('Arrêts du gardien', 'saves'),
      stat('Passes réussies', 'passPct', (x) => `${x} %`), stat('Hors-jeu', 'offsides', undefined, 'low'), stat('Fautes', 'fouls', undefined, 'low'), stat('Cartons jaunes', 'yellow', undefined, 'low'), st.h.red || st.a.red ? stat('Cartons rouges', 'red', undefined, 'low') : null)] : null,
    feed.length ? [h('div.sect', h('h2', 'Minute par minute'), h('span.small.muted', `${feed.length} actions`)),
      h('div.card.mbm', (all ? feed : feed.slice(0, 10)).map((f) => h('div.' + f.kind + (f.side ? '.' + f.side : ''), h('span.min', f.min || '·'), h('i'), h('span.grow', f.text), f.side ? h('span.tiny.muted', f.side === 'h' ? hn : an) : null)),
        feed.length > 10 ? h('button.btn.sm.ghost.block.mt-s', { onclick: () => { if (all) open_.delete(m.id); else open_.add(m.id); refresh(); } }, all ? 'Replier' : `Voir les ${feed.length} actions`) : null)] : null,
    live ? h('p.tiny.muted.center.mt', d.sync && d.sync.delay ? `Mise à jour automatique toutes les 30 secondes, avec ${secs(d.sync.delay)} de retard pour coller à ta télé.` : 'Mise à jour automatique toutes les 30 secondes. Ta télé est en retard sur l\'app ? Règle la synchro télé.') : null);
}

function compos(m, d) {
  if (!d.lineups || !d.lineups.h || !d.lineups.h.starters.length) return empty('📋', 'Compos pas encore annoncées', 'Les équipes de départ sont publiées environ une heure avant le coup d\'envoi. Les changements s\'affichent ensuite en direct.');
  const pl = (sd) => (p) => h('div.pl', h('b', p.num || ''), h('span.grow', playerName(m.id, sd, p), p.g ? h('span.mark', ' ' + '⚽'.repeat(Math.min(p.g, 4))) : null, p.rc ? h('span.mark', ' 🟥') : p.yc ? h('span.mark', ' 🟨') : null),
    p.out ? h('span.io.out', `▼${p.min ? ' ' + p.min : ''}`) : null, p.in ? h('span.io.in', `▲${p.min ? ' ' + p.min : ''}`) : null);
  const side = (id, t, sd) => h('div', h('div.row.gap-s', badge(id, 24), h('b.small', t.formation || '')), t.starters.map(pl(sd)), h('div.tiny.muted.mt-s', 'Remplaçants'), t.bench.map(pl(sd)));
  return h('div', h('div.sect', h('h2', 'Équipes de départ')), h('div.card', h('div.lineup', side(m.homeId, d.lineups.h, 'h'), side(m.awayId, d.lineups.a, 'a')), h('p.tiny.muted.mt', '▲ entré en jeu · ▼ remplacé (avec la minute) · ⚽ buteur · 🟨 🟥 cartons · touche un nom pour ouvrir sa fiche')),
    d.referee || d.attendance ? h('p.small.muted.center.mt', [d.referee ? `Arbitre : ${d.referee}` : null, d.attendance ? `${d.attendance.toLocaleString('fr-FR')} spectateurs` : null].filter(Boolean).join(' · ')) : null);
}

function clique(m, data, members, refresh) {
  if (!S.league) return empty('👥', 'Crée ta clique pour voir leurs pronos', 'Les pronos de tes potes s\'affichent ici dès le coup d\'envoi.', h('a.btn', { href: '#/moi' }, 'Mes cliques'));
  const react = (target, r) => h('div.reacts', data.reactions.map((e) => { const c = (r.counts.find((x) => x.emoji === e) || {}).n; return h('button' + (r.mine === e ? '.on' : ''), { 'aria-label': `Réagir ${e}`, 'aria-pressed': String(r.mine === e), onclick: async () => {
    try { await api(`/leagues/${S.league}/reactions`, { method: 'PUT', body: { matchId: m.id, targetId: target, emoji: r.mine === e ? null : e } }); refresh(); } catch (err) { fail(err); }
  } }, e, c ? h('small', c) : null); }));
  const row = (o, u, me) => h('div', { style: { padding: '10px 0', borderTop: '1px solid var(--line)' } },
    h('div.row.gap', avatar(u.emoji, 34, o.userId), h(me ? 'span.grow' : 'a.grow', me ? {} : { href: `#/joueur/${o.userId}` }, h('b', me ? 'Toi' : u.name), o.spied ? h('span.chip.cyan', { style: { marginLeft: '6px' } }, 'espionné') : null),
      h('span.pick', h('b', `${o.home}-${o.away}`), o.bonus ? h('span', { style: { color: 'var(--volt)' } }, '×2') : null, o.malus ? '💣' : null), o.points ? pointsChip(o.points) : null),
    o.ht ? h('div.tiny.muted', { style: { margin: '4px 0 0 46px' } }, `🔄 Coaching de mi-temps : avait joué ${o.ht.home}-${o.ht.away}`) : null,
    o.reactions ? h('div.mt-s', react(o.userId, o.reactions)) : null);
  const c = m.crowd;
  return h('div',
    h('div.sect', h('h2', data.league ? data.league.name : 'Ma clique'), h('span.small.muted', `${m.predCount}/${data.playerCount} pronos`)),
    m.started
      ? h('div.card', { style: { paddingTop: '4px' } }, m.mine ? row({ ...m.mine, userId: S.me.id }, { emoji: S.me.emoji }, true) : h('p.small.muted', { style: { padding: '10px 0' } }, 'Tu n\'as pas pronostiqué ce match.'),
        m.others.map((o) => row(o, members.get(o.userId) || { name: 'Joueur' })),
        m.coach ? h('div.row.gap', { style: { padding: '10px 0', borderTop: '1px solid var(--line)' } }, avatar('🤖', 34), h('span.grow', h('b', 'Le Coach'), h('div.tiny.muted', 'l\'algorithme joue aussi')), h('span.pick', h('b', `${m.coach.home}-${m.coach.away}`)), m.coach.points ? pointsChip(m.coach.points) : null) : null,
        m.malusHits.length ? h('p.small.mt', { style: { color: '#FF8FA6' } }, `💣 Malus réussi : ${m.malusHits.map((id) => (id === S.me.id ? 'toi' : (members.get(id) || {}).name)).join(', ')}. Les autres perdent ${data.jokers.malusPenalty} points.`) : null)
      : h('div.card', h('p', `${m.predCount} membre${m.predCount > 1 ? 's' : ''} sur ${data.playerCount} ${m.predCount > 1 ? 'ont' : 'a'} posé un prono.`), h('p.small.muted.mt-s', 'Tout sera dévoilé au coup d\'envoi. D\'ici là, seul un espionnage permet de voir le prono d\'un joueur.'),
        wagerChip(m, data) ? h('div.mt', wagerChip(m, data)) : data.playerCount > 1 ? h('button.btn.block.ghost.mt', { onclick: () => wagerSheet({ matchId: m.id, matchday: m.matchday, label: `${tname(m.homeId)} – ${tname(m.awayId)}`, after: refresh }) }, '🍺 Parier une bière (ou autre) sur ce match') : null,
        m.others.map((o) => row(o, members.get(o.userId) || { name: 'Joueur' }))),
    c ? [h('div.sect', h('h2', 'Tous les joueurs'), h('span.small.muted', `${c.n.toLocaleString('fr-FR')} pronos`)),
      h('div.card', h('div.prob', h('i.ph', { style: { width: c.home + '%' } }, c.home + ' %'), h('i.pd', { style: { width: c.draw + '%' } }, c.draw + ' %'), h('i.pa', { style: { width: c.away + '%' } }, c.away + ' %')),
        h('div.legend', h('span', tname(m.homeId)), h('span', 'Nul'), h('span', tname(m.awayId))),
        h('div.row.gap-s.wrap.mt', h('span.tiny.muted', 'Scores les plus joués'), c.top.map((s) => h('span.pick', h('b', `${s.home}-${s.away}`), s.pct + ' %'))))] : null);
}

export async function matchPage({ args, refresh }) {
  const md = Number(args[0]), id = Number(args[1]);
  const [data, pv, d, members] = await Promise.all([api(`/matchday/${md}${leagueQ()}`), api(`/stats/match/${id}`).catch(() => null), api(`/match/${id}/details`), leagueMembers()]);
  setServerTime(data.serverTime);
  const m = data.matches.find((x) => x.id === id);
  if (!m) throw new Error('Match introuvable.');
  const open = !m.started && m.status === 'scheduled';
  const tab = args[2] || (open ? 'analyse' : m.status === 'live' || !S.league ? 'direct' : 'clique');
  const pred = open ? predictor(m, data.jokers) : null;
  const body = tab === 'analyse' ? (pv ? analyse(m, pv, pred) : empty('📊', 'Analyse indisponible', 'Pas encore assez de matchs joués.')) : tab === 'compos' ? compos(m, d) : tab === 'clique' ? clique(m, data, members, refresh) : direct(m, d, data, members, refresh);
  if (m.status === 'live') S.poll = refresh;
  const cd = countdown(m.kickoff);
  return h('div',
    top(`J${md}`, { back: `#/pronos/${md}` }),
    h('div.hero', h('div.hero-teams',
      h('a.hero-team', { href: `#/equipe/${m.homeId}` }, badge(m.homeId, 56), tname(m.homeId)),
      m.homeScore != null ? h('div', h('div.hero-score', `${m.homeScore} - ${m.awayScore}`), m.status === 'live' ? h('span.chip.live', m.clock || 'En direct') : h('span.tiny.muted', 'Terminé'), d.ht && m.clock !== 'MT' ? h('div.tiny.muted', `MT ${d.ht.h}-${d.ht.a}`) : null) : h('div', h('div.hero-score.time', hhmm(m.kickoff)), h('span.tiny.muted', open && cd ? `dans ${cd}` : m.status === 'postponed' ? 'Reporté' : '')),
      h('a.hero-team', { href: `#/equipe/${m.awayId}` }, badge(m.awayId, 56), tname(m.awayId))),
      h('div.meta', h('span', icon('clock', 14), `${dayLabel(m.kickoff)} · ${hhmm(m.kickoff)}`), d.venue ? h('span', icon('pin', 14), d.venue) : null, d.tv ? (d.tv.logo ? h('span', icon('tv', 14), tvLogo(d.tv, { size: 15 })) : tvLogo(d.tv)) : null, m.status === 'scheduled' ? weatherChip(d.weather, { full: true }) : null),
      m.status === 'scheduled' && d.weather && d.weather.alert ? h('div.wx-alert', `⚠️ Conditions annoncées au coup d'envoi : ${d.weather.alert}.`) : null,
      m.odds || open ? h('div.row.mt', { style: { justifyContent: 'center' } }, oddsRow(m)) : null),
    seg(open ? [['analyse', 'Analyse'], ['direct', 'Direct'], ['compos', 'Compos'], ['clique', 'Clique']] : m.status === 'live' ? [['direct', 'Direct'], ['clique', 'Clique'], ['compos', 'Compos'], ['analyse', 'Analyse']] : [['clique', 'Clique'], ['direct', 'Direct'], ['compos', 'Compos'], ['analyse', 'Analyse']], tab, (v) => { history.replaceState(null, '', `#/match/${md}/${id}/${v}`); refresh(); }),
    body,
    pred ? h('div.sticky-pred', h('div.row.gap-s', h('b.small', 'Ton prono'), h('span.grow', pred.status), pred.bBonus, pred.bMalus, pred.clear),
      h('div.sp-row', h('b', S.teams.get(m.homeId).abbr), pred.sh, h('span.muted', '-'), pred.sa, h('b', S.teams.get(m.awayId).abbr))) : null);
}
