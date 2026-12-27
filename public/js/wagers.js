// Paris de potes : « je te parie une bière ». Défi entre deux membres, enjeu libre, et l'ardoise de la clique.
import { say, S, api, h, icon, toast, fail, sheet, avatar, seg, plural, countdown, leagueMembers } from './lib.js';
import { loadState } from './app.js';

const me = () => S.me.id;
const Who = (p) => (p.id === me() ? 'Toi' : p.name);

// Lancer un pari : sur un match précis ou sur toute la journée
export async function wagerSheet({ matchId = null, matchday, label, leagueId = S.league, toId = null, after } = {}) {
  if (!leagueId) return toast('Crée ou rejoins une clique pour parier avec tes potes.');
  const members = [...(await leagueMembers(leagueId)).entries()].filter(([id]) => id !== me());
  if (!members.length) return toast('Invite d\'abord un pote dans ta clique.');
  sheet('Pari de pote', (close) => {
    let target = toId || (members.length === 1 ? members[0][0] : null), scope = matchId ? 'match' : 'day', preset = S.state.stakes[0].label, stake = preset;
    // Enjeu libre : dès que le champ est vidé, on revient à l'enjeu prédéfini sélectionné (pas d'enjeu fantôme)
    const custom = h('input.input', { maxLength: 40, placeholder: 'Ou ton enjeu : « il lave ma voiture »', 'aria-label': 'Enjeu personnalisé', oninput: () => { stake = custom.value.trim() || preset; paint(); } });
    const people = h('div.w-people'), stakes = h('div.w-stakes'), line = h('p.w-line');
    const scopeBox = h('div');
    const btn = h('button.btn.block.mt', { onclick: async () => {
      if (!target) return toast('Choisis ton adversaire.');
      btn.disabled = true;
      try { await api(`/leagues/${leagueId}/wagers`, { method: 'POST', body: scope === 'match' ? { toId: target, matchId, stake } : { toId: target, scope: 'day', matchday, stake } }); close(); toast(`Pari lancé. À ${(members.find(([id]) => id === target) || [0, {}])[1].name || 'ton pote'} de relever avant le coup d'envoi.`, 'ok'); if (after) after(); }
      catch (e) { fail(e); btn.disabled = false; }
    } }, 'Lancer le pari');
    function paint() {
      people.replaceChildren(...members.map(([id, u]) => h('button' + (id === target ? '.on' : ''), { 'aria-pressed': String(id === target), onclick: () => { target = id; paint(); } }, avatar(u.emoji, 40, id), h('span', u.name))));
      stakes.replaceChildren(...S.state.stakes.map((s) => h('button' + (s.label === stake ? '.on' : ''), { 'aria-pressed': String(s.label === stake), onclick: () => { preset = stake = s.label; custom.value = ''; paint(); } }, s.label)));
      scopeBox.replaceChildren(matchId ? seg([['match', 'Sur ce match'], ['day', `Sur toute la J${matchday}`]], scope, (v) => { scope = v; paint(); }) : h('p.small.muted', `Sur toute la journée ${matchday}`));
      const t = target ? members.find(([id]) => id === target)[1].name : '…';
      line.replaceChildren('Je parie ', h('b', stake.toLowerCase()), ' avec ', h('b', t), scope === 'match' ? ` sur ${label}.` : ` sur la journée ${matchday}.`);
    }
    paint();
    return [h('div.tiny.muted', { style: { marginBottom: '6px' } }, 'Contre qui ?'), people, h('div.tiny.muted', { style: { margin: '14px 0 6px' } }, 'On parie quoi ?'), stakes, h('div.mt-s', custom), h('div.mt', scopeBox), line,
      h('p.tiny.muted', scope === 'match' ? 'Celui qui marque le moins de points sur ce match régale. Égalité : chacun garde sa mise.' : 'Celui qui marque le moins de points sur la journée (pièges et derbys compris) régale. Égalité : chacun garde sa mise.'),
      btn, h('p.tiny.muted.center.mt-s', 'Un pari d\'honneur entre potes : aucun argent ne passe par l\'app.')];
  });
}

const act = async (w, action, refresh, msg, leagueId = S.league) => { try { await api(`/leagues/${w.leagueId || leagueId}/wagers/${w.id}`, { method: 'PUT', body: { action } }); if (msg) toast(msg, 'ok'); await loadState(); refresh(); return true; } catch (e) { fail(e); return false; } };
// Anti double tap : les boutons de la ligne sont désactivés pendant la requête, et le restent jusqu'au rafraîchissement si elle réussit
const once = (fn) => async (e) => { const bs = [...e.currentTarget.parentElement.querySelectorAll('button')]; bs.forEach((b) => { b.disabled = true; }); if (!(await fn())) bs.forEach((b) => { b.disabled = false; }); };

// Défis reçus, à accepter ou refuser (écran Pronos et page de la clique)
export function inboxCards(list, refresh) {
  return (list || []).map((w) => h('div.card.wager.mt', h('div.row.gap', avatar(w.from.emoji, 40, w.from.id), h('div.grow', h('b', `${w.from.name} te parie ${w.stake.toLowerCase()}`), h('div.small.muted', `${w.label}. Réponse avant ${countdown(w.deadline) || 'le coup d\'envoi'}`))),
    h('div.row.gap.mt', h('button.btn.sm.grow', { onclick: once(() => act(w, 'accept', refresh, `Pari tenu ! ${say('cheers', '')}`.trim())) }, 'Je relève'), h('button.btn.sm.ghost', { onclick: once(() => act(w, 'decline', refresh, 'Pari refusé')) }, 'Pas cette fois'))));
}

// L'état de mon pari sur un match, affiché sur sa carte : en attente, en jeu, puis qui doit quoi
export function wagerChip(m, data) {
  const w = (data.myWagers || []).find((x) => x.scope === 'match' && x.matchId === m.id);
  if (!w) return null;
  const mine = w.from.id === me(), other = mine ? w.to : w.from, stake = w.stake.toLowerCase();
  if (w.status === 'pending') return h('span.chip.gold', mine ? `${other.name} n'a pas encore relevé` : `${other.name} te défie : réponds dans Clique`);
  if (w.status === 'accepted') return h('span.chip.gold', `${w.stake} en jeu contre ${other.name}`);
  if (w.status === 'draw') return h('span.chip', `Égalité avec ${other.name}, personne ne régale`);
  return w.winnerId === me() ? h('span.chip.volt', `${other.name} te doit ${stake}`) : h('span.chip.coral', `Tu dois ${stake} à ${other.name}`);
}

// L'ardoise : qui doit quoi à qui, paris en cours, derniers résultats
export async function ardoise(leagueId, refresh, { matchday } = {}) {
  const v = await api(`/leagues/${leagueId}/wagers`);
  const vs = (w) => h('span', h('b', Who(w.from)), ' contre ', h('b', Who(w.to)));
  const un = (w) => w.stake.toLowerCase();
  const debt = (w) => { const win = w.winnerId === w.from.id ? w.from : w.to, lose = w.winnerId === w.from.id ? w.to : w.from, mine = win.id === me(), owe = lose.id === me();
    return h('div.li', avatar(null, 36, owe ? win.id : lose.id), h('div.grow', h('b', owe ? `Tu dois ${un(w)} à ${win.name}` : mine ? `${lose.name} te doit ${un(w)}` : `${lose.name} doit ${un(w)} à ${win.name}`),
      h('div.small.muted', win.score == null || lose.score == null ? w.label : `${w.label}, ${plural(win.score, 'point')} à ${lose.score}`)), // points des deux parieurs, pas le score du match
      mine ? h('button.btn.sm.ghost', { type: 'button', onclick: once(() => act(w, 'settle', refresh, 'Dette réglée, ardoise effacée', leagueId)) }, 'C\'est réglé') : owe ? h('span.small.muted', 'À régler') : null); };
  const other = (w) => (w.from.id === me() ? w.to : w.to.id === me() ? w.from : null);
  return h('div',
    h('div.sect', h('h2', 'L\'ardoise')),
    inboxCards(v.inbox.map((w) => ({ ...w, leagueId })), refresh),
    v.debts.length || v.running.length || v.sent.length ? h('div.list.plain', v.debts.map(debt),
      v.running.map((w) => { const o = other(w); return h('div.li', avatar(null, 36, (o || w.from).id), h('div.grow', o ? h('b', `${w.stake} contre ${o.name}`) : vs(w), h('div.small.muted', o ? /^Journée/.test(w.label) ? `Sur la ${w.label.replace(/^J/, 'j')}` : w.label : `${w.stake}, ${w.label}`)), h('span.hot', 'En jeu')); }),
      v.sent.map((w) => h('div.li', avatar(null, 36, w.to.id), h('div.grow', h('b', `Tu défies ${w.to.name}`), h('div.small.muted', `${w.stake}, ${w.label}`)), h('button.btn.sm.ghost', { type: 'button', onclick: once(() => act(w, 'cancel', refresh, 'Pari retiré', leagueId)) }, 'Retirer'))))
      : h('p.muted', 'Rien à régler. Parie une bière, un kebab ou une corvée sur un match ou sur la journée : le perdant régale, et l\'app s\'en souvient.'),
    h('button.btn.block.mt', { type: 'button', onclick: () => wagerSheet({ matchday: matchday || S.state.currentMatchday, leagueId, after: refresh }) }, 'Lancer un pari'),
    v.history.length ? h('details.more', h('summary', h('span', `Derniers paris (${v.history.length})`), icon('down', 18)), h('div.list.plain', v.history.map((w) => h('div.li', h('div.grow', vs(w), h('div.small.muted', `${w.stake}, ${w.label}`)),
      h('span.small.muted', w.status === 'draw' ? `Égalité, ${plural(w.from.score, 'pt')} partout` : `${w.winnerId === me() ? 'Tu gagnes' : `${(w.winnerId === w.from.id ? w.from : w.to).name} gagne`}${w.settled ? ', réglé' : ''}`))))) : null);
}
