// Démarrage, navigation et écran d'accueil hors connexion.
import { applyFan, avatar, logo, S, api, h, $, icon, toast, fail, sheet, field, skeleton, empty, num, dayLabel, hhmm } from './lib.js';
import { lockupSvg } from './brand.js';
import { pronos } from './pronos.js';
import { matchPage } from './match.js';
import { board, bilan, player, duel } from './board.js';
import { statsPage, teamPage } from './stats.js';
import { playersPage } from './players.js';
import { coachPage } from './coach.js';
import { scoutPage } from './scout.js';
import { leaguePage, createLeagueSheet, joinLeagueSheet } from './league.js';
import { mePage, seasonPage, rulesPage, notifsPage, adminPage } from './me.js';
import { awardsPage, celebrate } from './awards.js';

const ROUTES = {
  pronos: [pronos, 'pronos'], express: [(c) => pronos({ ...c, express: true }), 'pronos'], match: [matchPage, 'pronos'],
  classement: [board, 'classement'], bilan: [bilan, 'classement'], joueur: [player, 'classement'], duel: [duel, 'classement'],
  stats: [statsPage, 'scout'], equipe: [teamPage, 'scout'], joueurs: [playersPage, 'scout'], // #/joueurs = annuaire L1, #/joueurs/:id = fiche scout
  scout: [scoutPage, 'scout'], coach: [coachPage, 'scout'], // #/scout = le hub Ligue 1, #/coach = le scout IA (la discussion)
  moi: [mePage, 'moi'], clique: [leaguePage, 'clique'], saison: [seasonPage, 'moi'], regles: [rulesPage, 'moi'], notifs: [notifsPage, 'moi'], admin: [adminPage, 'moi'], medailles: [awardsPage, 'moi'],
};
const TABS = [['pronos', 'Pronos', 'pronos'], ['classement', 'Classement', 'rank'], ['clique', 'Clique', 'users'], ['scout', 'Scout', 'search']]; // le profil est derrière l'avatar, en haut à droite

export function setLeague(id) {
  S.league = id;
  try { localStorage.setItem('cb_league', id == null ? '' : String(id)); } catch { /* stockage indisponible */ }
}
export async function loadState() {
  S.state = await api('/state');
  S.me = S.state.user;
  S.teams = new Map(S.state.teams.map((t) => [t.id, t]));
  applyFan();
  let saved = null;
  try { saved = Number(localStorage.getItem('cb_league')) || null; } catch { /* ignore */ }
  const ids = S.state.leagues.map((l) => l.id);
  S.league = ids.includes(S.league) ? S.league : ids.includes(saved) ? saved : ids[0] || null;
  return S.state;
}

// L'en-tête des quatre onglets : le blason, la clique (touche pour en changer), et ton profil
export function appHead(onchange) {
  const cur = S.state.leagues.find((l) => l.id === S.league), n = S.state.unread;
  return h('header.app-head', logo(28),
    h('button.league-pill', { type: 'button', onclick: () => pickLeague(onchange), 'aria-label': cur ? `${cur.name}, changer de clique` : 'Créer ma clique' }, h('span.t', cur ? cur.name : 'Créer ma clique'), icon('down', 15)),
    h('a.me-btn', { href: '#/moi', 'aria-label': `Mon profil${n ? `, ${n} notification${n > 1 ? 's' : ''} non lue${n > 1 ? 's' : ''}` : ''}` }, avatar(S.me.emoji, 32, S.me.id), n ? h('i') : null));
}
export function pickLeague(onchange) {
  sheet('Mes cliques', (close) => [
    S.state.leagues.length
      ? h('div.list', S.state.leagues.map((l) => h('button.li', { onclick: () => { setLeague(l.id); close(); onchange(); } },
        h('div.grow', h('div', { style: { fontWeight: 600 } }, l.name), h('div.small.muted', `${l.size} joueur${l.size > 1 ? 's' : ''}${l.prize ? ' · ' + l.prize : ''}`)),
        l.id === S.league ? h('span', { style: { color: 'var(--volt-t)' } }, icon('check')) : null)))
      : h('p.muted', 'Tu joues déjà dans la compétition globale. Crée ta clique pour défier tes potes : pièges, espionnage et duels n\'existent qu\'entre membres d\'une même clique.'),
    h('div.row.gap', h('button.btn.grow', { onclick: () => { close(); createLeagueSheet(); } }, icon('plus', 18), 'Créer une clique'),
      h('button.btn.ghost.grow', { onclick: () => { close(); joinLeagueSheet(); } }, 'J\'ai un code')),
  ]);
}
export const bell = () => h('a.icon-btn', { href: '#/notifs', 'aria-label': `Notifications${S.state.unread ? ` (${S.state.unread} non lues)` : ''}` }, icon('bell', 22), S.state.unread ? h('i.dot') : null);
export const top = (title, { back, right } = {}) => h('header.top', back ? h('a.icon-btn', { href: back === true ? '#/pronos' : back, 'aria-label': 'Retour', onclick: (e) => { if (back === true && history.length > 1) { e.preventDefault(); history.back(); } } }, icon('back', 24)) : null, h('h1', title), right || null);

let token = 0, pollTimer = null;
async function render(keepScroll = false) {
  const my = ++token;
  const [name = 'pronos', ...args] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [view, tab] = ROUTES[name] || ROUTES.pronos;
  const root = $('#app');
  S.poll = null;
  document.body.dataset.view = name;
  $('#tabs > div').replaceChildren(...TABS.map(([r, label, ic]) => h('a' + (r === tab ? '.on' : ''), { href: '#/' + r, 'aria-current': r === tab ? 'page' : null }, icon(ic, 22), label)));
  if (!keepScroll) { root.replaceChildren(skeleton()); window.scrollTo(0, 0); }
  try {
    const node = await view({ args, refresh: () => render(true) });
    if (my !== token) return;
    root.replaceChildren(node);
  } catch (e) {
    if (my !== token) return;
    root.replaceChildren(top('Oups', { back: '#/pronos' }), empty(null, 'Ça n\'a pas marché', e.message, h('button.btn', { onclick: () => render() }, 'Réessayer')));
  }
}
function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (!document.hidden && S.poll && !$('.sheet-wrap')) S.poll(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.poll) S.poll(); });
}

// --- Hors connexion : accueil, inscription, connexion ----------------------
function readInvite() {
  const q = new URLSearchParams(location.search);
  if (q.get('invite')) {
    try { sessionStorage.setItem('cb_invite', JSON.stringify({ code: q.get('invite'), by: q.get('by') })); } catch { /* ignore */ }
    history.replaceState(null, '', location.pathname + location.hash);
  }
  try { return JSON.parse(sessionStorage.getItem('cb_invite') || 'null'); } catch { return null; }
}
const clearInvite = () => { try { sessionStorage.removeItem('cb_invite'); } catch { /* ignore */ } };

async function landing(invite) {
  let preview = null, pub = null;
  let dead = false;
  if (invite) { preview = await api(`/public/invite/${encodeURIComponent(invite.code)}${invite.by ? `?by=${encodeURIComponent(invite.by)}` : ''}`).catch(() => null); if (!preview) { dead = true; clearInvite(); } }
  pub = await api('/public').catch(() => null);
  let mode = preview ? 'register' : null; // null : l'écran d'accueil, sans formulaire
  const root = $('#app');
  document.body.dataset.view = 'accueil';
  const open = (m) => { mode = m; draw(); window.scrollTo(0, 0); const f = root.querySelector('input'); if (f) f.focus({ preventScroll: true }); };
  const draw = () => {
    const head = h('div.brand', { html: lockupSvg(30) });
    if (!mode) {
      root.replaceChildren(h('div.landing', head, h('div.grow'),
        dead ? h('p.note', 'Ce lien d\'invitation n\'existe plus. Demande-en un nouveau à ton pote, ou crée ton compte et entre son code plus tard.') : null,
        h('h1', 'Ça se joue', h('br'), 'entre nous.'),
        h('p.promise', 'Neuf matchs de Ligue 1, neuf scores à poser, et ta clique pour seul public.'),
        h('button.btn.block.big', { type: 'button', onclick: () => open('register') }, 'Créer mon compte'),
        h('button.btn.block.bare', { type: 'button', onclick: () => open('login') }, 'J\'ai déjà un compte'),
        h('p.fine', pub && pub.players >= 1000 ? `${num(pub.players)} joueurs, ${num(pub.leagues)} cliques. Gratuit, sans mise d'argent` : 'Gratuit, entre amis, sans mise d\'argent')));
      return;
    }
    const reg = mode === 'register';
    const name = h('input.input', { name: 'username', autocomplete: 'username', maxLength: 20, required: true, autocapitalize: 'off' });
    const pass = h('input.input', { name: 'password', type: 'password', autocomplete: reg ? 'new-password' : 'current-password', minLength: 6, required: true });
    const code = h('input.input', { name: 'code', maxLength: 16, autocapitalize: 'characters', value: preview ? invite.code.toUpperCase() : '' });
    const btn = h('button.btn.block.big', { type: 'submit' }, reg ? (preview ? `Rejoindre ${preview.name}` : 'Créer mon compte') : 'Me connecter');
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault(); btn.disabled = true;
      try {
        if (reg) await api('/auth/register', { method: 'POST', body: { username: name.value, password: pass.value, inviteCode: code.value || undefined, by: invite && invite.by ? Number(invite.by) : undefined } });
        else await api('/auth/login', { method: 'POST', body: { username: name.value, password: pass.value } });
        if (reg) clearInvite();
        await start();
      } catch (err) { fail(err); btn.disabled = false; }
    } }, field('Pseudo', name), field('Mot de passe', pass, reg ? '6 caractères minimum.' : null), reg && !preview ? field('Code d\'invitation (facultatif)', code, 'Un pote t\'a invité ? Entre son code pour rejoindre sa clique.') : null, btn);
    const facts = preview ? [`${preview.size} joueur${preview.size > 1 ? 's' : ''} ${preview.size > 1 ? 't\'attendent' : 't\'attend'}`, preview.prize ? `À gagner : ${preview.prize}` : null, preview.forfeit ? `Pour le dernier : ${preview.forfeit}` : null,
      preview.next ? `Prochaine journée : ${dayLabel(preview.next.kickoff).toLowerCase()}, ${hhmm(preview.next.kickoff)}` : null].filter(Boolean) : [];
    root.replaceChildren(h('div.landing.form', head,
      preview ? h('div.invite-h', h('h1', preview.inviter ? `${preview.inviter} te défie.` : 'Ta clique t\'attend.'), h('p.promise', preview.name), h('ul.facts', facts.map((f) => h('li', f))))
        : h('h1.small-h', reg ? 'Crée ton compte.' : 'Content de te revoir.'),
      form,
      h('button.btn.block.bare', { type: 'button', onclick: () => open(reg ? 'login' : 'register') }, reg ? 'J\'ai déjà un compte' : 'Créer un compte'),
      reg ? h('p.fine', 'Jeu gratuit entre amis, sans mise d\'argent. En créant un compte, tu acceptes que ton pseudo et tes pronos soient visibles des autres joueurs après chaque coup d\'envoi.') : null));
  };
  draw();
}

async function start() {
  const invite = readInvite();
  try { await loadState(); } catch (e) {
    if (e.status === 401) { $('#tabs').hidden = true; return landing(invite); }
    $('#app').replaceChildren(empty(null, 'Connexion impossible', e.message, h('button.btn', { onclick: () => location.reload() }, 'Réessayer')));
    return;
  }
  // Un lien d'invitation ouvert par un joueur déjà inscrit : il rejoint la clique directement
  if (invite) {
    clearInvite();
    try {
      const r = await api('/leagues/join', { method: 'POST', body: { code: invite.code, by: invite.by ? Number(invite.by) : undefined } });
      await loadState(); setLeague(r.id);
      toast(r.already ? `Tu es déjà dans ${r.name}` : `Bienvenue dans ${r.name} !`, 'ok');
    } catch (e) { fail(e); }
  }
  $('#tabs').hidden = false;
  window.removeEventListener('hashchange', onHash); window.addEventListener('hashchange', onHash);
  startPolling();
  render();
  setTimeout(celebrate, 2500);
}
const onHash = () => render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();
