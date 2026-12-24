// Écran Pronos : la journée, les matchs, les scores à poser, les jokers.
import { weatherChip, say, tvLogo, fanPack, fanOn, derbyName, confirmSheet, S, api, h, icon, logo, toast, fail, sheet, empty, badge, formDots, avatar, hhmm, dayLabel, dm, countdown, setServerTime, nowMs, odd, pts, nth, KIND, leagueQ, go, plural } from './lib.js';
import { leaguePill, bell, pickLeague } from './app.js';
import { createLeagueSheet, joinLeagueSheet } from './league.js';
import { pushStatus, enablePush } from './push.js';
import { favTeamSheet } from './me.js';
import { wagerSheet, inboxCards, wagerChip } from './wagers.js';
import { showDuels } from './board.js';
import { coachingSheet } from './match.js';

const names = () => new Map(); // rempli par vue (userId -> {name, emoji})
let members = names();

export function pointsChip(p, mine) {
  if (!p) return null;
  const k = KIND[p.kind];
  return h('span.pick.' + k.cls, mine ? 'Toi ' : null, p.pts ? h('b', pts(p.pts)) : null, h('span', p.pts ? `${k.label}${p.doubled ? ' ×2' : ''}${p.daring ? ' 🎲' : ''}${p.wild ? ' 🤯' : ''}` : mine ? say('miss', 'Raté') : 'Raté'));
}

// Sélecteur de score : « – » tant que rien n'est posé (différent de 0)
export function stepper(value, onchange, label) {
  const out = h('output' + (value == null ? '.none' : ''), { 'aria-live': 'polite' }, value == null ? '–' : value);
  const set = (v) => { value = v; out.textContent = v == null ? '–' : v; out.className = v == null ? 'none' : ''; };
  const el = h('div.stepper', { role: 'group', 'aria-label': `Buts ${label}` },
    h('button', { type: 'button', 'aria-label': `Un but de moins pour ${label}`, onclick: () => onchange(value == null ? 0 : Math.max(0, value - 1)) }, icon('minus', 20)),
    out,
    h('button', { type: 'button', 'aria-label': `Un but de plus pour ${label}`, onclick: () => onchange(value == null ? 1 : Math.min(15, value + 1)) }, icon('plus', 20)));
  el.set = set;
  return el;
}

// Pronos dont l'enregistrement différé n'est pas encore parti : envoyés tout de suite (requête « keepalive »)
// quand la page est fermée, rechargée ou passe en arrière-plan, pour ne pas perdre le dernier tap
const pendingSaves = new Set();
const flushSaves = () => { for (const job of [...pendingSaves]) job(true); };
window.addEventListener('pagehide', flushSaves);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSaves(); });

// Bloc de saisie d'un prono (carte de match et fiche de match) : enregistrement automatique
export function predictor(m, jokersRef, onsaved) {
  const st = m.mine ? { home: m.mine.home, away: m.mine.away, bonus: m.mine.bonus, malus: m.mine.malus } : { home: null, away: null, bonus: false, malus: false };
  const status = h('span.saved', { 'aria-live': 'polite' }, m.mine ? [icon('check', 14), say('saved', 'Enregistré')] : '');
  let timer, seq = 0, send = null;
  const save = () => {
    clearTimeout(timer); pendingSaves.delete(send);
    status.className = 'saved wait'; status.replaceChildren('Enregistrement…');
    const my = ++seq;
    // Envoi différé de 450 ms ; `now` = la page se ferme ou passe en arrière-plan, on envoie tout de suite (voir flushSaves)
    const job = send = async (now = false) => {
      clearTimeout(timer); pendingSaves.delete(job);
      try {
        const r = await api(`/predictions/${m.id}`, { method: 'PUT', body: st, keepalive: now });
        if (my !== seq) return;
        m.mine = { ...r.prediction };
        Object.assign(jokersRef, r.jokers);
        status.className = 'saved'; status.replaceChildren(icon('check', 14), say('saved', 'Enregistré'));
        clear.hidden = false;
        if (onsaved) onsaved();
      } catch (e) {
        if (my !== seq) return;
        status.className = 'saved err'; status.replaceChildren('Non enregistré');
        fail(e);
        if (e.status === 409) setTimeout(() => go(location.hash), 900); // match commencé : on recharge
        if (e.status === 400 && m.mine) { st.bonus = m.mine.bonus; st.malus = m.mine.malus; paint(); }
        else if (e.status === 400) { st.bonus = false; st.malus = false; paint(); }
      }
    };
    pendingSaves.add(job);
    timer = setTimeout(job, 450);
  };
  const setScore = (side, v) => {
    if (st.home == null && st.away == null) { st.home = 0; st.away = 0; }
    st[side] = v; paint(); save();
  };
  const sh = stepper(st.home, (v) => setScore('home', v), 'domicile');
  const sa = stepper(st.away, (v) => setScore('away', v), 'extérieur');
  const toggle = (key) => {
    if (st.home == null) return toast('Pose d\'abord ton score, puis ton joker.');
    const used = key === 'bonus' ? jokersRef.bonusUsed : jokersRef.malusUsed, max = key === 'bonus' ? jokersRef.bonusMax : jokersRef.malusMax;
    if (!st[key] && used >= max) return toast(key === 'bonus' ? `Tes ${max} bonus ×2 sont déjà posés sur cette journée.` : 'Ton malus est déjà posé sur cette journée.');
    st[key] = !st[key]; paint(); save();
    if (st[key]) toast(key === 'bonus' ? 'Bonus ×2 posé : points doublés si ton score est exact.' : `Malus posé : si ton score est exact, les autres membres de ta clique perdent ${jokersRef.malusPenalty} points.`);
  };
  const bBonus = h('button.joker.bonus', { type: 'button', onclick: () => toggle('bonus') }, '×2');
  const bMalus = h('button.joker.malus', { type: 'button', onclick: () => toggle('malus') }, '💣');
  const clear = h('button.icon-btn', { type: 'button', hidden: !m.mine, 'aria-label': 'Effacer mon prono', style: { width: '34px', height: '34px', color: 'var(--mu)' }, onclick: async () => {
    clearTimeout(timer); pendingSaves.delete(send); seq++;
    try { const r = await api(`/predictions/${m.id}`, { method: 'DELETE' }); Object.assign(jokersRef, r.jokers || {}); m.mine = null; Object.assign(st, { home: null, away: null, bonus: false, malus: false }); paint(); status.replaceChildren(''); clear.hidden = true; if (onsaved) onsaved(); } catch (e) { fail(e); }
  } }, icon('x', 16));
  function paint() {
    sh.set(st.home); sa.set(st.away);
    bBonus.classList.toggle('on', st.bonus); bMalus.classList.toggle('on', st.malus);
    bBonus.setAttribute('aria-pressed', String(st.bonus)); bMalus.setAttribute('aria-pressed', String(st.malus));
    bBonus.setAttribute('aria-label', `Bonus ×2 : points doublés si score exact${st.bonus ? ' (posé)' : ''}`);
    bMalus.setAttribute('aria-label', `Malus : les autres perdent ${jokersRef.malusPenalty} points si ton score est exact${st.malus ? ' (posé)' : ''}`);
  }
  paint();
  return { sh, sa, bBonus, bMalus, status, clear, apply: (hh, aa) => { st.home = hh; st.away = aa; paint(); save(); } };
}

export function oddsRow(m) {
  if (!m.odds) return h('span.tiny.muted', 'Cotes à venir');
  const up = S.state.config.upsetOdds, dare = S.state.config.daringOdds;
  const o = (label, v) => h('span' + (v >= up ? '.up' : dare && v >= dare ? '.dare' : ''), { title: v >= up ? 'Score exact sur ce résultat = 5 points' : dare && v >= dare ? 'Pari osé : prime d\'audace si tu as le bon résultat' : null }, label, h('b', odd(v)));
  return h('div.odds', { 'aria-label': `Cotes : domicile ${odd(m.odds.home)}, nul ${odd(m.odds.draw)}, extérieur ${odd(m.odds.away)}` }, o('1', m.odds.home), o('N', m.odds.draw), o('2', m.odds.away));
}

function teamRow(id, ctx, right) {
  return h('div.m-team', badge(id, 38), h('div.grow', h('div.name', S.teams.get(id).name),
    ctx ? h('div.sub', h('span', nth(ctx.rank)), formDots(ctx.form)) : null), right);
}

// Ce match compte double pour toi : ton club de cœur, ou un derby contre le club d'un pote
// Mode supporter : quand ton club joue cette journée, l'app te le dit dans sa langue
function fanBanner(data) {
  const pack = fanOn() ? fanPack() : null, club = S.me.favTeam;
  if (!pack) return null;
  const m = data.matches.find((x) => (x.homeId === club || x.awayId === club) && !x.started && x.status === 'scheduled');
  if (!m) return null;
  const home = m.homeId === club, opp = S.teams.get(home ? m.awayId : m.homeId).name;
  return h('a.fanbar', { href: `#m${m.id}`, onclick: (e) => { e.preventDefault(); const el = document.getElementById('m' + m.id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } },
    badge(club, 44), h('div.grow', h('b', Date.parse(m.kickoff) - nowMs() < 24 * 3600e3 ? (home ? pack.homeLine : pack.hype) : pack.p ? `${pack.p.hello} ${pack.cry}` : pack.cry), h('div.small', `${home ? `${opp} ${pack.at}` : `Déplacement chez ${opp}`} · ${dayLabel(m.kickoff).toLowerCase()} ${hhmm(m.kickoff)}${m.mine ? '' : pack.p ? ` · ton prono manque, ${pack.p.mate}` : ' · ton prono manque'}`)));
}

function stakes(m, data) {
  const c = S.state.config, out = [];
  const pack = fanOn() ? fanPack() : null;
  const later = !m.started;
  // Pari osé : ton prono annonce une issue à grosse cote, la prime d'audace est en jeu
  if (later && m.mine && m.odds && c.daringOdds) {
    const o = m.odds[m.mine.home > m.mine.away ? 'home' : m.mine.home < m.mine.away ? 'away' : 'draw'];
    const lvl = c.daringOdds2 && o >= c.daringOdds2 ? 2 : o >= c.daringOdds ? 1 : 0;
    if (lvl) out.push(h('span.chip.dare', { title: 'Prime d\'audace' }, `🎲 Pari osé : ${pts(lvl)} si ça passe`));
  }
  if (m.myClub && c.fanBonus) out.push(pack ? h('span.chip.club', later ? `❤️ ${pack.cry} ${pts(c.fanBonus)} si score exact` : `❤️ ${pack.cry}`) : h('span.chip.gold', later ? `❤️ Ton club : ${pts(c.fanBonus)} si score exact` : '❤️ Ton club'));
  if (m.derby) {
    const mineSide = m.derby.home.includes(S.me.id) ? 'home' : m.derby.away.includes(S.me.id) ? 'away' : null;
    const rivals = (mineSide ? m.derby[mineSide === 'home' ? 'away' : 'home'] : [...m.derby.home, ...m.derby.away]).map((id) => (members.get(id) || {}).name).filter(Boolean);
    const dn = derbyName(m) || 'Derby';
    out.push(h('span.chip.coral', mineSide ? `🔥 ${dn} contre ${rivals.join(', ')}${later ? ` : ${m.derby.stake} pts en jeu` : ''}` : `🔥 ${dn} ${rivals.join(' – ')}`));
  }
  {
    const wc = wagerChip(m, data); if (wc && m.started) out.push(wc);
  }
  return out.length ? h('div.row.gap-s.wrap', { style: { margin: '2px 0 8px' } }, out) : null;
}

function matchCard(m, data, onsaved) {
  const href = `#/match/${m.matchday}/${m.id}`;
  const live = m.status === 'live';
  const off = m.status === 'postponed' || m.status === 'cancelled';
  if (!m.started && !off) {
    const p = predictor(m, data.jokers, onsaved);
    const cd = countdown(m.kickoff);
    return h('article.match' + (!m.mine && Date.parse(m.kickoff) - nowMs() < 48 * 3600e3 ? '.todo' : '') + (m.myClub ? '.myclub' : ''), { id: 'm' + m.id },
      h('div.m-head', h('div.grow', h('b', hhmm(m.kickoff)), tvLogo(m.tv, { compact: true, size: 15 }), weatherChip(m.weather), cd && Date.parse(m.kickoff) - nowMs() < 48 * 3600e3 ? h('span', { style: { color: 'var(--amber)' } }, `Verrouillé dans ${cd}`) : null), wagerChip(m, data) || (S.league && data.playerCount > 1 ? h('button.w-btn', { type: 'button', 'aria-label': 'Lancer un pari de pote sur ce match', onclick: () => wagerSheet({ matchId: m.id, matchday: m.matchday, label: `${S.teams.get(m.homeId).name} – ${S.teams.get(m.awayId).name}`, after: () => go(location.hash) }) }, '🍺 Parier') : null), p.status, p.clear),
      stakes(m, data),
      teamRow(m.homeId, m.ctx && m.ctx.home, p.sh), teamRow(m.awayId, m.ctx && m.ctx.away, p.sa),
      h('div.m-foot', oddsRow(m), h('span.grow'), p.bBonus, p.bMalus, h('a.btn.sm.ghost', { href, 'aria-label': 'Analyse du match' }, 'Analyse', icon('next', 14))),
      m.others.length ? h('div.others', m.others.map((o) => h('span.o-pick.spied', avatar((members.get(o.userId) || {}).emoji, 26, o.userId), h('b', `${o.home}-${o.away}`), o.bonus ? '×2' : null, o.malus ? '💣' : null, icon('eye', 13)))) : null);
  }
  const sc = (v) => h('span.score' + (m.homeScore == null ? '.dim' : ''), v == null ? '–' : v);
  return h('article.match' + (live ? '.live' : ''), { id: 'm' + m.id },
    h('a', { href, style: { display: 'block' }, 'aria-label': `${S.teams.get(m.homeId).name} – ${S.teams.get(m.awayId).name}, détails du match` },
      h('div.m-head', h('div.grow', live ? h('span.chip.live', m.clock || 'En direct') : off ? h('span.chip', m.status === 'postponed' ? 'Reporté' : 'Annulé') : m.status === 'finished' ? h('span', `Terminé · ${dm(m.kickoff)}`) : h('span', `${hhmm(m.kickoff)} · coup d\'envoi donné`),
        live ? tvLogo(m.tv, { compact: true, size: 15 }) : null), h('span', { style: { color: 'var(--mu)' } }, icon('lock', 14))),
      stakes(m, data),
      teamRow(m.homeId, null, sc(m.homeScore)), teamRow(m.awayId, null, sc(m.awayScore))),
    h('div.m-foot',
      m.mine ? h('span.pick', 'Ton prono ', h('b', `${m.mine.home}-${m.mine.away}`), m.mine.bonus ? h('span', { style: { color: 'var(--volt)' } }, '×2') : null, m.mine.malus ? '💣' : null, m.mine.ht ? h('span', { title: `Changé à la mi-temps (avant : ${m.mine.ht.home}-${m.mine.ht.away})` }, '🔄') : null) : h('span.pick.k-miss', 'Pas de prono'),
      m.halftime && m.mine && data.jokers.halftimeMax > 0 && !data.jokers.halftimeUsed ? h('button.btn.sm', { type: 'button', onclick: () => coachingSheet(m, data, () => go(location.hash)) }, '🔄 Coaching') : null,
      m.mine && m.mine.points ? pointsChip(m.mine.points) : null, h('span.grow'),
      m.highlights ? h('a.btn.sm.ghost', { href: m.highlights, target: '_blank', rel: 'noopener' }, icon('play', 14), 'Résumé') : null),
    m.others.length || m.coach ? h('div.others', { 'aria-label': 'Pronos de la clique' },
      m.others.map((o) => { const u = members.get(o.userId) || {}; return h('a.o-pick', { href: href + '/clique', title: u.name }, avatar(u.emoji, 26, o.userId), h('b', `${o.home}-${o.away}`), o.ht ? '🔄' : null, o.points && o.points.pts ? h('span', { style: { color: 'var(--volt)', fontWeight: 700 } }, pts(o.points.pts)) : null, o.malus && o.points && o.points.malusHit ? '💣' : null); }),
      m.coach ? h('a.o-pick', { href: href + '/clique', title: 'Le Coach (algorithme)' }, avatar('🤖', 26), h('b', `${m.coach.home}-${m.coach.away}`), m.coach.points && m.coach.points.pts ? h('span.muted', pts(m.coach.points.pts)) : null) : null) : null);
}

// Le duel de la journée dans le championnat de la clique
function duelBanner(d) {
  if (!d) return null;
  const lead = d.state === 'next' ? null : d.me - d.opp.score;
  return h('a.duel' + (lead > 0 ? '.win' : lead < 0 ? '.lose' : ''), { href: '#/classement', onclick: showDuels, 'aria-label': `Ton duel de la journée contre ${d.opp.name}` },
    h('span.tag', '⚔️ ', d.state === 'next' ? 'Ton duel' : d.state === 'live' ? 'Duel en cours' : lead > 0 ? 'Duel gagné' : lead < 0 ? 'Duel perdu' : 'Duel nul'),
    h('span.side', avatar(S.me.emoji, 30, S.me.id), h('b', 'Toi')),
    h('span.sc', d.state === 'next' ? 'VS' : `${d.me} - ${d.opp.score}`),
    h('span.side', h('b.ellip', d.opp.name), avatar(d.opp.emoji, 30, d.opp.userId)));
}

export async function pronos({ args, refresh, express }) {
  const n = Number(args[0]) || S.state.currentMatchday;
  const [data, lg] = await Promise.all([api(`/matchday/${n}${leagueQ()}`), S.league ? api(`/leagues/${S.league}`).catch(() => null) : null]);
  setServerTime(data.serverTime);
  members = new Map((lg ? lg.members : []).map((u) => [u.id, { name: u.username, emoji: u.emoji }]));
  const md = S.state.matchdays.find((d) => d.n === n) || {};
  const open = data.matches.filter((m) => !m.started && m.status === 'scheduled');
  const count = () => data.matches.filter((m) => m.mine).length;
  const todo = () => open.filter((m) => !m.mine).length;

  // Résumé de la journée : avancement et jokers
  const sum = h('div.summary');
  const fillBtn = h('button.btn.sm.block.line.mt-s', { title: 'Pose le prono conseillé par le modèle sur chaque match vide, à ajuster ensuite', onclick: async () => {
    fillBtn.disabled = true;
    try { const r = await api(`/matchday/${n}/autofill`, { method: 'POST', body: { league: S.league } }); toast(`${plural(r.filled, 'prono conseillé posé', 'pronos conseillés posés')} : ajuste-les à ta sauce.`, 'ok'); refresh(); } catch (e) { fail(e); fillBtn.disabled = false; }
  } });
  const primer = h('div');
  const paintSum = () => {
    const j = data.jokers, first = open[0];
    sum.replaceChildren(...[
      h('span.chip' + (todo() ? '' : '.volt'), `${count()}/${data.matches.length} pronos`),
      first && countdown(first.kickoff) ? h('span.chip', icon('clock', 13), `Coup d'envoi dans ${countdown(first.kickoff)}`) : null,
      h('span.chip' + (j.bonusUsed < j.bonusMax && open.length ? '.volt' : ''), `×2 ${j.bonusMax - j.bonusUsed}/${j.bonusMax}`),
      h('span.chip' + (j.malusUsed < j.malusMax && open.length ? '.coral' : ''), `💣 ${j.malusMax - j.malusUsed}/${j.malusMax}`),
      j.halftimeMax ? h('span.chip' + (j.halftimeUsed ? '' : '.cyan'), { title: 'Coaching de mi-temps : un changement de prono à la pause, une fois par journée' }, `🔄 ${j.halftimeUsed ? 0 : 1}/1`) : null,
      S.league && open.length ? h('button.chip.cyan', { onclick: spy, 'aria-label': `Espionner un joueur, ${j.spiesLeft} restant` }, icon('eye', 13), `Espionner (${j.spiesLeft})`) : null].filter(Boolean));
    fillBtn.hidden = todo() < 2;
    fillBtn.replaceChildren(icon('bolt', 16), `Remplir les ${todo()} matchs en 1 tap (tu ajustes après)`);
  };
  const onsaved = async () => {
    paintSum();
    const d = S.state.matchdays.find((x) => x.n === n); if (d) d.myPreds = count();
    // Après le premier prono : proposer les rappels (jamais avant)
    let seen = false; try { seen = !!localStorage.getItem('cb_primer'); } catch { /* ignore */ }
    if (seen || primer.childNodes.length) return;
    const st = await pushStatus();
    if (st !== 'off' && st !== 'install') return;
    const hide = () => { try { localStorage.setItem('cb_primer', '1'); } catch { /* ignore */ } primer.replaceChildren(); };
    primer.replaceChildren(h('div.card.hl.mt', h('h3', '🔔 Un rappel avant chaque coup d\'envoi ?'),
      h('p.small.muted.mt-s', st === 'install' ? 'Sur iPhone, ajoute d\'abord Cliquebet à ton écran d\'accueil : les notifications s\'activent ensuite dans « Moi ».' : 'Préviens-moi 2 h avant un match sans prono, à chaque but et quand mes points tombent. Tu choisis ensuite ce que tu gardes.'),
      h('div.row.gap.mt', st === 'install' ? h('a.btn.sm.grow', { href: '#/moi', onclick: hide }, 'Voir comment faire') : h('button.btn.sm.grow', { onclick: async (e) => { e.target.disabled = true; try { await enablePush(); toast('Notifications activées', 'ok'); hide(); } catch (err) { fail(err); hide(); } } }, 'Activer'),
        h('button.btn.sm.ghost', { onclick: hide }, 'Plus tard'))));
  };
  function spy() {
    const j = data.jokers;
    if (!j.spiesLeft) return toast('Tu as utilisé tous tes espionnages de la saison.');
    sheet('Espionner un joueur', (close) => [
      h('p.muted', `Tu vois tous ses pronos de la journée ${n} avant le coup d\'envoi. Il te reste ${plural(j.spiesLeft, 'espionnage')} pour toute la saison : ça ne se rembourse pas.`),
      h('div.list', (lg ? lg.members : []).filter((u) => u.id !== S.me.id).map((u) => h('button.li', { disabled: j.spied.includes(u.id), onclick: () => confirmSheet(`Espionner ${u.username} ?`, `Tu dépenses un de tes ${plural(j.spiesLeft, 'espionnage')} de la saison. Ça ne se rembourse pas.`, 'Espionner', async () => {
        try { await api('/spy', { method: 'POST', body: { targetId: u.id, matchday: n, league: S.league } }); close(); toast(`Les pronos de ${u.username} sont dévoilés 👁`, 'ok'); refresh(); } catch (e) { fail(e); }
      }) }, avatar(u.emoji, 32, u.id), h('span.grow', u.username), j.spied.includes(u.id) ? h('span.chip.cyan', 'Déjà espionné') : icon('eye', 18)))),
    ]);
  }
  paintSum();

  // Liste des matchs, regroupés par jour
  const list = h('div');
  let day = '';
  const shown = express ? open : data.matches;
  for (const m of shown) {
    const d = dayLabel(m.kickoff);
    if (d !== day) { day = d; list.append(h('div.mday', d)); }
    list.append(matchCard(m, data, onsaved));
  }
  if (express && !open.length) list.append(empty('✅', 'Rien à pronostiquer', 'Tous les matchs de la journée sont partis ou déjà terminés.', h('a.btn', { href: '#/pronos' }, 'Voir la journée')));

  const dayBar = h('div.days', { role: 'tablist', 'aria-label': 'Journées' }, S.state.matchdays.map((d) => {
    const cls = ['day', d.n === n ? 'on' : '', d.n === S.state.currentMatchday ? 'cur' : '', d.liveNow ? 'live' : '', d.state === 'done' ? 'done' : ''].filter(Boolean).join('.');
    const left = d.state !== 'done' && d.n === S.state.currentMatchday && d.myPreds < d.total;
    return h('a.' + cls, { href: `#/pronos/${d.n}`, role: 'tab', 'aria-selected': String(d.n === n), 'aria-label': `Journée ${d.n}` }, h('b', `J${d.n}`), d.liveNow ? h('span', 'direct') : left ? h('i.todo') : h('span', dm(d.first)));
  }));
  setTimeout(() => { const on = dayBar.querySelector('.on'); if (on) dayBar.scrollLeft = on.offsetLeft - dayBar.clientWidth / 2 + on.clientWidth / 2; }, 0);

  if (data.matches.some((m) => m.status === 'live') || (open[0] && Date.parse(open[0].kickoff) - nowMs() < 3600e3)) S.poll = refresh;
  const done = md.state === 'done';
  const cfg = S.state.config;
  return h('div',
    h('header.top', logo(30), h('div.grow', leaguePill(refresh)), bell()),
    express ? h('div.row.between', h('h2', 'Prono express'), h('a.chip', { href: `#/pronos/${n}` }, 'Tout voir')) : dayBar,
    h('div.row.between.wrap.gap-s', h('h2', `Journée ${n}`), done && S.league ? h('a.chip.volt', { href: `#/bilan/${n}` }, '🏆 Bilan de la journée') : null),
    express ? null : inboxCards(S.state.wagerInbox, async () => { refresh(); }),
    duelBanner(data.duel),
    express ? null : fanBanner(data),
    h('div.mt-s', sum), fillBtn, primer,
    S.state.leagues.length && !S.me.favTeam && !express ? h('button.card.row.gap.mt', { style: { width: '100%', textAlign: 'left' }, onclick: () => favTeamSheet(refresh) }, h('span', { style: { fontSize: '26px' } }, '❤️'), h('div.grow', h('b', 'Choisis ton club de cœur'), h('div.small.muted', `${pts(cfg.fanBonus)} pts sur ses scores exacts, et des derbys contre les clubs de tes potes.`)), icon('next', 16)) : null,
    !S.state.leagues.length && !express ? h('div.card.hl.mt', h('h3', 'Joue contre ta clique'),
      h('p.small.muted.mt-s', 'Tu es inscrit à la compétition globale. Crée ta clique pour débloquer le classement entre potes, le malus, l\'espionnage et la Gazette.'),
      h('div.row.gap.mt', h('button.btn.sm.grow', { onclick: () => createLeagueSheet() }, 'Créer ma clique'), h('button.btn.sm.ghost.grow', { onclick: () => joinLeagueSheet() }, 'J\'ai un code'))) : null,
    list,
    open.length && !express ? h('a.scale', { href: '#/regles', 'aria-label': 'Barème, voir les règles' }, h('div', h('b', '1'), 'bon résultat'), h('div', h('b', '2'), 'bon écart'), h('div', h('b', '3'), 'score exact'), h('div', h('b', '5'), `exact, cote ≥ ${odd(cfg.upsetOdds)}`)) : null);
}
export { pickLeague };
