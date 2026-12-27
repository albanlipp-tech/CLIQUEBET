// Écran Pronos : une ligne par match, deux cases où écrire le score au clavier. Le curseur avance tout seul.
import { say, fanPack, fanOn, confirmSheet, S, api, h, icon, toast, fail, sheet, empty, badge, avatar, hhmm, dayLabel, dm, countdown, setServerTime, nowMs, odd, pts, KIND, leagueQ, go, plural } from './lib.js';
import { appHead, pickLeague } from './app.js';
import { createLeagueSheet, joinLeagueSheet } from './league.js';
import { pushStatus, enablePush } from './push.js';
import { favTeamSheet } from './me.js';
import { inboxCards } from './wagers.js';
import { showDuels } from './board.js';
import { coachingSheet, needText, cliqueLive } from './match.js';

const tname = (id) => S.teams.get(id).name;
export const sc = (a, b) => `${a}–${b}`;

export function pointsChip(p, mine) {
  if (!p) return null;
  const k = KIND[p.kind];
  return h('span.pick.' + k.cls, p.pts ? h('b', pts(p.pts)) : null, h('span', p.pts ? `${k.label}${p.doubled ? ', doublé' : ''}${p.daring ? ', osé' : ''}${p.wild ? ', score fou' : ''}` : mine ? say('miss', 'Raté') : 'Raté'));
}

// Pronos dont l'enregistrement différé n'est pas encore parti : envoyés tout de suite (requête « keepalive »)
// quand la page est fermée, rechargée ou passe en arrière-plan, pour ne pas perdre le dernier tap
const pendingSaves = new Set();
const flushSaves = () => { for (const job of [...pendingSaves]) job(true); };
window.addEventListener('pagehide', flushSaves);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSaves(); });
const drafts = new Map(); // un seul des deux scores posé : gardé le temps de la session

// La saisie d'un prono : enregistrement automatique dès que les deux scores sont posés.
// `onpaint` redessine l'écran, `onsaved` est appelé quand le serveur a confirmé.
export function entry(m, jokersRef, { onpaint = () => {}, onsaved } = {}) {
  const st = m.mine ? { home: m.mine.home, away: m.mine.away, bonus: m.mine.bonus, malus: m.mine.malus } : { home: null, away: null, bonus: false, malus: false, ...drafts.get(m.id) };
  const e = { m, st, state: m.mine ? 'saved' : 'idle' };
  let timer, seq = 0, send = null;
  const full = () => st.home != null && st.away != null;
  const save = () => {
    clearTimeout(timer); pendingSaves.delete(send);
    e.state = 'wait';
    const my = ++seq;
    // Envoi différé de 450 ms ; `now` = la page se ferme ou passe en arrière-plan, on envoie tout de suite (voir flushSaves)
    const job = send = async (now = false) => {
      clearTimeout(timer); pendingSaves.delete(job);
      try {
        const r = await api(`/predictions/${m.id}`, { method: 'PUT', body: { ...st }, keepalive: now });
        if (my !== seq) return;
        m.mine = { ...r.prediction };
        Object.assign(jokersRef, r.jokers);
        e.state = 'saved'; onpaint();
        if (onsaved) onsaved();
      } catch (err) {
        if (my !== seq) return;
        e.state = 'err';
        fail(err);
        if (err.status === 409) setTimeout(() => go(location.hash), 900); // match commencé : on recharge
        if (err.status === 400) { st.bonus = !!(m.mine && m.mine.bonus); st.malus = !!(m.mine && m.mine.malus); }
        onpaint();
      }
    };
    pendingSaves.add(job);
    timer = setTimeout(job, 450);
  };
  e.full = full;
  e.set = (side, v) => {
    st[side] = v;
    if (full()) { drafts.delete(m.id); save(); } else { clearTimeout(timer); pendingSaves.delete(send); drafts.set(m.id, { home: st.home, away: st.away }); }
    onpaint();
  };
  // On quitte le match avec une case vide : les deux vidées effacent le prono, une seule rend le score enregistré
  e.leave = () => { if (full() || !m.mine) return; if (st.home == null && st.away == null) return e.clear(); st.home = m.mine.home; st.away = m.mine.away; drafts.delete(m.id); onpaint(); };
  e.apply = (a, b) => { st.home = a; st.away = b; drafts.delete(m.id); save(); onpaint(); };
  e.toggle = (key) => {
    if (!full()) return toast('Pose d\'abord ton score.');
    const bonus = key === 'bonus', used = bonus ? jokersRef.bonusUsed : jokersRef.malusUsed, max = bonus ? jokersRef.bonusMax : jokersRef.malusMax;
    if (!st[key] && used >= max) return toast(bonus ? `Tu as déjà doublé ${plural(max, 'match', 'matchs')} sur cette journée.` : 'Ton piège est déjà posé sur cette journée.');
    st[key] = !st[key]; save(); onpaint();
    if (st[key]) toast(bonus ? 'Match doublé : tes points comptent deux fois si ton score est exact.' : `Piège posé : si ton score est exact, ta clique perd ${jokersRef.malusPenalty} points.`);
  };
  e.clear = async () => {
    clearTimeout(timer); pendingSaves.delete(send); seq++; drafts.delete(m.id);
    try {
      if (m.mine) { const r = await api(`/predictions/${m.id}`, { method: 'DELETE' }); Object.assign(jokersRef, r.jokers || {}); }
      m.mine = null; Object.assign(st, { home: null, away: null, bonus: false, malus: false }); e.state = 'idle'; onpaint();
      if (onsaved) onsaved();
    } catch (err) { fail(err); }
  };
  return e;
}

// Les deux cases du score. `onfull` : les deux chiffres sont écrits.
export function scoreInputs(e, { big = false, onfull } = {}) {
  const { m, st } = e;
  const box = (side, id) => h('input.num-in' + (big ? '.big' : ''), { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off', enterkeyhint: 'next', 'aria-label': `Buts de ${tname(id)}`,
    onfocus: (ev) => { const t = ev.target; setTimeout(() => { if (document.activeElement === t) t.select(); }, 0); },
    oninput: (ev) => {
      // Le chiffre tapé remplace le précédent, où que soit le curseur
      const d = (String(ev.data || '').replace(/\D/g, '') || ev.target.value.replace(/\D/g, '')).slice(-1);
      ev.target.value = d;
      e.set(side, d === '' ? null : Number(d));
      if (d === '') return;
      if (st.home == null) return els.home.focus();
      if (side === 'home') return els.away.focus();
      if (onfull) onfull();
    },
    onkeydown: (ev) => { if (ev.key === 'Backspace' && side === 'away' && ev.target.value === '') { ev.preventDefault(); els.home.focus(); } else if (ev.key === 'Enter') { ev.preventDefault(); if (side === 'home') els.away.focus(); else if (onfull && e.full()) onfull(); else ev.target.blur(); } } });
  const els = { home: box('home', m.homeId), away: box('away', m.awayId) };
  els.paint = () => { for (const k of ['home', 'away']) { const v = st[k] == null ? '' : String(st[k]); if (els[k].value !== v) els[k].value = v; } };
  els.paint();
  return els;
}

// « 1 chance sur 11 » : plus parlant qu'un pourcentage seul
const odds1 = (p) => (p >= 0.004 ? `1 chance sur ${Math.round(1 / p)}` : 'presque aucune chance');
const pc = (p) => (p >= 0.0095 ? `${Math.round(p * 100)} %` : 'moins de 1 %');
/** Les scores les plus probables, à toucher pour les poser, et la probabilité du score écrit. */
export function chancesBlock(e) {
  const c = e.m.chances, { st } = e;
  if (!c) return null;
  const at = (a, b) => (c.grid[Math.min(7, a)][Math.min(7, b)] || 0) / 1000;
  const chips = h('div.chances', { role: 'group', 'aria-label': 'Scores les plus probables' }), txt = h('p.chance-txt', { 'aria-live': 'polite' });
  const el = h('div', chips, txt);
  el.paint = () => {
    const on = (x) => st.home === x.h && st.away === x.a;
    chips.replaceChildren(...c.top.map((x) => h('button' + (on(x) ? '.on' : ''), { type: 'button', 'aria-pressed': String(on(x)), 'aria-label': `${sc(x.h, x.a)}, ${pc(at(x.h, x.a))}`, onclick: () => e.apply(x.h, x.a) }, h('b', sc(x.h, x.a)), h('span', pc(at(x.h, x.a))))));
    const past = c.similar >= 80;
    if (e.full()) { const p = at(st.home, st.away), n = c.seen[Math.min(7, st.home)][Math.min(7, st.away)]; txt.replaceChildren(h('b', `${sc(st.home, st.away)} : ${odds1(p)}.`), past ? ` Tombé ${n ? plural(n, 'fois', 'fois') : 'aucune fois'} sur ${c.similar.toLocaleString('fr-FR')} matchs comparables.` : ''); }
    else txt.textContent = `Scores les plus probables, d'après ${[c.market ? 'les cotes des bookmakers' : 'la saison en cours', past ? `${c.similar.toLocaleString('fr-FR')} matchs comparables depuis 1993` : null].filter(Boolean).join(' et ')}.`;
  };
  el.paint();
  return el;
}

// « Doubler », « Piéger », effacer
export function jokerRow(e, jokersRef, { analysis = true } = {}) {
  const { m, st } = e, keys = [];
  const joker = (key, label) => {
    const left = h('span'), b = h('button.pad-joker', { type: 'button', onclick: () => e.toggle(key) }, label, ' ', left);
    keys.push(() => { const u = key === 'bonus' ? jokersRef.bonusUsed : jokersRef.malusUsed, mx = key === 'bonus' ? jokersRef.bonusMax : jokersRef.malusMax; left.textContent = `${Math.max(0, mx - u)}/${mx}`; b.classList.toggle('on', st[key]); b.classList.toggle('off', !e.full() || (!st[key] && u >= mx)); b.setAttribute('aria-pressed', String(st[key])); });
    return b;
  };
  const wipe = h('button.icon-btn.pad-x', { type: 'button', 'aria-label': 'Effacer mon prono', onclick: () => e.clear() }, icon('x', 17));
  keys.push(() => { wipe.hidden = st.home == null && st.away == null; });
  const el = h('div.pad-head', analysis ? h('a.pad-link', { href: `#/match/${m.matchday}/${m.id}` }, h('span', 'Analyse'), icon('next', 14)) : h('span.grow'), joker('bonus', 'Doubler'), joker('malus', 'Piéger'), wipe);
  el.paint = () => keys.forEach((f) => f());
  el.paint();
  return el;
}

export function oddsRow(m) {
  if (!m.odds) return h('span.small.muted', 'Cotes à venir');
  const up = S.state.config.upsetOdds, dare = S.state.config.daringOdds;
  const o = (label, v) => h('span' + (v >= up ? '.up' : dare && v >= dare ? '.dare' : ''), { title: v >= up ? 'Score exact sur ce résultat = 5 points' : dare && v >= dare ? 'Pari osé : prime d\'audace si tu as le bon résultat' : null }, label, h('b', odd(v)));
  return h('div.odds', { 'aria-label': `Cotes : domicile ${odd(m.odds.home)}, nul ${odd(m.odds.draw)}, extérieur ${odd(m.odds.away)}` }, o('1', m.odds.home), o('N', m.odds.draw), o('2', m.odds.away));
}

const minuteOf = (c) => { const x = /(\d+)/.exec(String(c || '')); return x ? Number(x[1]) : null; };
export function minuteBar(m) {
  const min = m.clock === 'MT' ? 45 : minuteOf(m.clock);
  return h('div.minbar', h('b', m.clock === 'MT' ? 'MT' : m.clock || 'Direct'), h('span', h('i', { style: { width: `${Math.min(100, ((min || 0) / 90) * 100)}%` } })), h('small', '90\''));
}

let active = null; // le match déplié (probabilités, doubler, piéger), gardé entre deux rafraîchissements
const daysSheet = (n) => sheet('Aller à une journée', (close) => [h('div.day-grid', S.state.matchdays.map((d) => h('a' + (d.n === n ? '.on' : '') + (d.state === 'done' ? '.done' : ''), { href: `#/pronos/${d.n}`, onclick: close, 'aria-current': d.n === n ? 'true' : null }, h('b', d.n), h('span', d.liveNow ? 'direct' : dm(d.first)))))]);

export async function pronos({ args, refresh, express }) {
  const n = Number(args[0]) || S.state.currentMatchday;
  const [data, lg] = await Promise.all([api(`/matchday/${n}${leagueQ()}`), S.league ? api(`/leagues/${S.league}`).catch(() => null) : null]);
  setServerTime(data.serverTime);
  const members = new Map((lg ? lg.members : []).map((u) => [u.id, { name: u.username, emoji: u.emoji }]));
  const md = S.state.matchdays.find((d) => d.n === n) || {};
  const matches = express ? data.matches.filter((m) => !m.started && m.status === 'scheduled') : data.matches;
  const isOpen = (m) => !m.started && m.status === 'scheduled';
  const open = data.matches.filter(isOpen), live = data.matches.filter((m) => m.status === 'live');
  const entries = new Map(open.map((m) => [m.id, entry(m, data.jokers, { onpaint: () => paint(m.id), onsaved: () => saved(m) })]));
  const posed = (m) => (entries.has(m.id) ? entries.get(m.id).full() : !!m.mine);
  const count = () => data.matches.filter(posed).length;
  const nextTodo = (from) => { const i = open.findIndex((m) => m.id === from); return [...open.slice(i + 1), ...open.slice(0, i + 1)].find((m) => !posed(m)) || null; };
  if (!entries.has(active)) active = null;

  // --- En-tête : journée, avancement ---
  const sub = h('p.lede', { 'aria-live': 'polite' }), ticks = h('div.ticks', { 'aria-hidden': 'true' });
  const paintHead = () => {
    const d = data.duel, duelTxt = d && d.state !== 'next' ? `Duel contre ${d.opp.name} : ${d.me} à ${d.opp.score}` : null;
    const cd = open[0] && countdown(open[0].kickoff);
    sub.textContent = live.length ? `En direct. ${duelTxt || `${count()} sur ${data.matches.length} posés`}`
      : !open.length ? (md.state === 'done' ? `Terminée. ${duelTxt || ''}`.trim() : duelTxt || 'Tous les matchs sont partis')
        : `${count()} sur ${data.matches.length} posés.${cd ? ` ${data.matches.some((m) => m.started) ? 'Prochain match' : 'Coup d\'envoi'} dans ${cd.replace(/^(\d+) j$/, '$1 jours')}` : ''}`;
    doneBox.hidden = !(open.length && !live.length && open.every(posed));
    ticks.replaceChildren(...data.matches.map((m) => h('i' + (m.id === active ? '.now' : posed(m) ? '.on' : ''))));
  };
  const i = S.state.matchdays.findIndex((d) => d.n === n), prev = S.state.matchdays[i - 1], next = S.state.matchdays[i + 1];
  const arrow = (d, ic) => (d ? h('a.icon-btn.muted', { href: `#/pronos/${d.n}`, 'aria-label': `Journée ${d.n}` }, icon(ic, 20)) : h('span.icon-btn'));
  const head = h('div.day-head', h('div', h('button.day-title', { type: 'button', onclick: () => daysSheet(n), 'aria-label': `Journée ${n}, choisir une autre journée` }, h('h1', `Journée ${n}`)), sub), express ? h('a.small.muted', { href: `#/pronos/${n}` }, 'Tout voir') : h('div.row', arrow(prev, 'back'), arrow(next, 'next')));

  // --- Une ligne par match ---
  const first = new Set(open.filter((m) => !posed(m)).map((m) => m.id)); // pas encore posés : après la saisie, on passe au suivant
  const rows = new Map(); // id -> { el, ins, paint }
  const names = (m, mid, after) => [h('span.t.h', tname(m.homeId)), badge(m.homeId, 22), mid, badge(m.awayId, 22), h('span.t.a', h('span.ellip', tname(m.awayId)), after)];
  function openRow(m) {
    const e = entries.get(m.id), tag = h('em');
    const ins = scoreInputs(e, { onfull: () => {
      if (!first.has(m.id)) return;
      first.delete(m.id);
      const nx = nextTodo(m.id);
      if (nx) rows.get(nx.id).ins.home.focus(); else { document.activeElement.blur(); activate(null); }
    } });
    const line = h('div.mrow', { onclick: (ev) => { if (ev.target.closest('input')) return; (e.st.home == null || e.full() ? ins.home : ins.away).focus(); } },
      names(m, h('span.mid', h('span.boxes', ins.home, h('i', '–'), ins.away), h('small', hhmm(m.kickoff))), tag));
    const el = h('div.mwrap', { id: 'm' + m.id, onfocusin: () => activate(m.id), onfocusout: (ev) => { if (!el.contains(ev.relatedTarget)) e.leave(); } }, line);
    let more = null, ch = null, jk = null;
    const paint = () => {
      const on = active === m.id;
      el.classList.toggle('on', on); el.classList.toggle('todo', !e.full());
      if (on && !more) {
        ch = chancesBlock(e); jk = jokerRow(e, data.jokers);
        more = h('div.mmore', ch, m.others.length ? h('p.chance-txt', 'Espionné : ', m.others.map((o) => `${(members.get(o.userId) || {}).name || 'un joueur'} ${sc(o.home, o.away)}`).join(', ')) : null, jk);
        el.append(more);
      } else if (!on && more) { more.remove(); more = ch = jk = null; }
      ins.paint(); if (ch) ch.paint(); if (jk) jk.paint();
      tag.textContent = e.state === 'err' ? 'non enregistré' : [e.st.bonus ? '×2' : null, e.st.malus ? 'piège' : null].filter(Boolean).join(' ');
    };
    rows.set(m.id, { el, ins, paint }); paint();
    return el;
  }
  function pastRow(m) {
    const off = m.status === 'postponed' || m.status === 'cancelled', p = m.mine && m.mine.points;
    return h('a.mrow.past' + (m.status === 'live' ? '.live' : ''), { id: 'm' + m.id, href: `#/match/${m.matchday}/${m.id}`, 'aria-label': `${tname(m.homeId)} – ${tname(m.awayId)}${m.homeScore != null ? `, ${sc(m.homeScore, m.awayScore)}` : ''}${m.mine ? `, ton prono ${sc(m.mine.home, m.mine.away)}` : ''}` },
      names(m, h('span.mid', off ? h('span.hh', m.status === 'postponed' ? 'Reporté' : 'Annulé') : [h('span.sc', h('b', m.homeScore ?? '–'), h('i', '–'), h('b', m.awayScore ?? '–')), h('small', m.status === 'live' ? h('u', m.clock || 'direct') : null, m.mine ? `toi ${sc(m.mine.home, m.mine.away)}` : 'pas de prono')])),
      p ? h('b.gain' + (p.pts ? '' : '.zero'), p.pts ? pts(p.pts) : '0') : null);
  }
  function activate(id) { if (active === id) return; const old = rows.get(active); active = id; if (old) old.paint(); if (rows.has(id)) rows.get(id).paint(); paintHead(); }
  const list = h('div.mlist');
  let day = '';
  const feature = !express && live.length ? live.find((m) => m.mine) || live[0] : null;
  for (const m of matches) {
    if (m === feature) continue;
    const d = dayLabel(m.kickoff);
    if (d !== day) { day = d; list.append(h('div.mday', d)); }
    list.append(entries.has(m.id) ? openRow(m) : pastRow(m));
  }
  if (express && !open.length) list.append(empty(null, 'Rien à pronostiquer', 'Tous les matchs de la journée sont partis ou déjà terminés.', h('a.btn', { href: '#/pronos' }, 'Voir la journée')));

  // --- Le match en direct, en grand ---
  const spotlight = () => {
    const m = feature;
    if (!m) return null;
    const j = data.jokers, canCoach = m.halftime && m.mine && j.halftimeMax > 0 && !j.halftimeUsed;
    return [h('section.live-card', h('a', { href: `#/match/${m.matchday}/${m.id}`, 'aria-label': `${tname(m.homeId)} ${m.homeScore}–${m.awayScore} ${tname(m.awayId)}, ouvrir le direct` },
      h('div.duo', h('div', badge(m.homeId, 46), tname(m.homeId)), h('div.duo-sc', m.homeScore ?? 0, h('i', '–'), m.awayScore ?? 0), h('div', badge(m.awayId, 46), tname(m.awayId))),
      minuteBar(m), h('p', needText(m))),
      canCoach ? h('button.btn.block.mt', { type: 'button', onclick: () => coachingSheet(m, data, () => go(location.hash)) }, 'Changer mon prono à la mi-temps') : null),
      cliqueLive(m, members, `#/match/${m.matchday}/${m.id}/clique`)];
  };

  // --- « Ta journée est posée » ---
  const doneBox = h('section.pad-done', { hidden: true },
    h('h2', 'Ta journée est posée.'), h('p', 'Personne ne voit tes scores avant le coup d\'envoi. Tu peux les changer jusque-là.'),
    S.league ? h('a.btn.block', { href: `#/clique/${S.league}` }, 'Voir qui a déjà posé') : h('button.btn.block', { type: 'button', onclick: () => createLeagueSheet() }, 'Créer ma clique'));
  let seen = false; try { seen = !!localStorage.getItem('cb_primer'); } catch { /* ignore */ }
  if (!seen && open.length) pushStatus().then((st) => {
    if (st !== 'off') return;
    const hide = () => { try { localStorage.setItem('cb_primer', '1'); } catch { /* ignore */ } b.remove(); };
    const b = h('button.pad-remind', { type: 'button', onclick: async () => { try { await enablePush(); toast('Rappels activés', 'ok'); } catch (err) { fail(err); } hide(); } }, 'Me rappeler avant chaque match sans prono');
    doneBox.append(b);
  }).catch(() => {});
  function paint(id) {
    const e = entries.get(id);
    if (e.full() && document.activeElement && !rows.get(id).el.contains(document.activeElement)) first.delete(id);
    rows.get(id).paint(); paintHead();
  }
  const saved = () => { const d = S.state.matchdays.find((x) => x.n === n); if (d) d.myPreds = data.matches.filter((m) => m.mine).length; paintExtras(); };

  function spy() {
    const j = data.jokers;
    if (!j.spiesLeft) return toast('Tu as utilisé tous tes espionnages de la saison.');
    sheet('Espionner un joueur', (close) => [
      h('p.muted', `Tu vois tous ses pronos de la journée ${n} avant le coup d'envoi. Il te reste ${plural(j.spiesLeft, 'espionnage')} pour toute la saison : ça ne se rembourse pas.`),
      h('div.list', (lg ? lg.members : []).filter((u) => u.id !== S.me.id).map((u) => h('button.li', { disabled: j.spied.includes(u.id), onclick: () => confirmSheet(`Espionner ${u.username} ?`, `Tu dépenses un de tes ${plural(j.spiesLeft, 'espionnage')} de la saison. Ça ne se rembourse pas.`, 'Espionner', async () => {
        try { await api('/spy', { method: 'POST', body: { targetId: u.id, matchday: n, league: S.league } }); close(); toast(`Les pronos de ${u.username} sont dévoilés`, 'ok'); refresh(); } catch (e) { fail(e); }
      }) }, avatar(u.emoji, 32, u.id), h('span.grow', u.username), j.spied.includes(u.id) ? h('span.small.muted', 'Déjà espionné') : icon('next', 16)))),
    ]);
  }

  // --- Sous les matchs : ce qui pimente la journée ---
  const extras = h('div');
  const line = (title, subt, props, right = icon('next', 16)) => h(props.href ? 'a.li' : 'button.li', props, h('div.grow', h('b', title), subt ? h('div.small.muted', subt) : null), right);
  function paintExtras() {
    if (express) return;
    const todo = open.filter((m) => !posed(m)).length, d = data.duel, pack = fanOn() ? fanPack() : null, club = S.me.favTeam;
    const mine = club ? open.find((m) => m.homeId === club || m.awayId === club) : null;
    extras.replaceChildren(...[h('div.list.plain.mt', [
      md.state === 'done' && S.league ? line(`Bilan de la journée ${n}`, 'Tes points, la clique, la Gazette', { href: `#/bilan/${n}` }) : null,
      d && d.state === 'next' ? line(`Ton duel : ${d.opp.name}`, 'Le meilleur total de la journée prend la victoire', { href: '#/classement', onclick: showDuels }) : null,
      todo > 1 ? line(`Remplir les ${todo} matchs restants`, 'Avec les scores conseillés par l\'analyse, à ajuster ensuite', { onclick: async (ev) => { const b = ev.currentTarget; b.disabled = true; try { const r = await api(`/matchday/${n}/autofill`, { method: 'POST', body: { league: S.league } }); toast(`${plural(r.filled, 'score conseillé posé', 'scores conseillés posés')} : ajuste-les à ta sauce.`, 'ok'); refresh(); } catch (e) { fail(e); b.disabled = false; } } }) : null,
      S.league && open.length ? line('Espionner un joueur', `Il t'en reste ${data.jokers.spiesLeft} pour la saison`, { onclick: spy }) : null,
      pack && mine ? line(Date.parse(mine.kickoff) - nowMs() < 24 * 3600e3 ? (mine.homeId === club ? pack.homeLine : pack.hype) : pack.cry, `${tname(club)} joue ${dayLabel(mine.kickoff).toLowerCase()}. ${pts(S.state.config.fanBonus)} points si ton score est exact`, { href: `#/match/${mine.matchday}/${mine.id}` }) : null,
      S.state.leagues.length && !club ? line('Choisis ton club de cœur', `${pts(S.state.config.fanBonus)} points sur ses scores exacts, et des derbys contre tes potes`, { onclick: () => favTeamSheet(refresh) }) : null,
      line('Règles et barème', `1, 2, 3 ou 5 points par match`, { href: '#/regles' })])].filter(Boolean));
  }

  if (live.length || (open[0] && Date.parse(open[0].kickoff) - nowMs() < 3600e3)) S.poll = () => { if (!document.activeElement || !document.activeElement.matches('input')) refresh(); }; // jamais pendant la saisie
  const root = h('div.pronos', appHead(refresh), head, ticks,
    express ? null : inboxCards(S.state.wagerInbox, async () => { refresh(); }),
    !S.state.leagues.length && !express ? h('div.note', h('b', 'Joue contre ta clique'), h('p', 'Crée-la pour débloquer le classement entre potes, les pièges, l\'espionnage et la Gazette.'), h('div.row.gap.mt', h('button.btn.sm.grow', { onclick: () => createLeagueSheet() }, 'Créer ma clique'), h('button.btn.sm.ghost.grow', { onclick: () => joinLeagueSheet() }, 'J\'ai un code'))) : null,
    spotlight(), list, doneBox, extras);
  paintHead(); paintExtras();
  return root;
}
export { pickLeague };
