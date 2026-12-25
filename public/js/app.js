// Démarrage, navigation et écran d'accueil hors connexion.
import { applyFan, S, api, h, $, icon, toast, fail, sheet, field, seg, skeleton, empty, num, dayLabel, hhmm } from './lib.js';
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
  stats: [statsPage, 'classement'], equipe: [teamPage, 'classement'], joueurs: [playersPage, 'classement'], // #/joueurs = annuaire L1, #/joueurs/:id = fiche scout
  scout: [scoutPage, 'scout'], coach: [coachPage, 'scout'], // #/scout = le hub Ligue 1, #/coach = le scout IA (la discussion)
  moi: [mePage, 'moi'], clique: [leaguePage, 'clique'], saison: [seasonPage, 'moi'], regles: [rulesPage, 'moi'], notifs: [notifsPage, 'moi'], admin: [adminPage, 'moi'], medailles: [awardsPage, 'moi'],
};
const TABS = [['pronos', 'Pronos', 'pronos'], ['classement', 'Classement', 'trophy'], ['clique', 'Clique', 'users'], ['scout', 'Scout', 'board'], ['moi', 'Moi', 'user']];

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

// Sélecteur de clique (en haut des écrans Pronos et Classement)
export function leaguePill(onchange) {
  const cur = S.state.leagues.find((l) => l.id === S.league);
  return h('button.league-pill', { onclick: () => pickLeague(onchange), 'aria-label': 'Changer de clique' }, icon('users', 16), h('span.t', cur ? cur.name : 'Créer ma clique'), icon('down', 14));
}
export function pickLeague(onchange) {
  sheet('Mes cliques', (close) => [
    S.state.leagues.length
      ? h('div.list', S.state.leagues.map((l) => h('button.li', { onclick: () => { setLeague(l.id); close(); onchange(); } },
        h('div.grow', h('div', { style: { fontWeight: 600 } }, l.name), h('div.small.muted', `${l.size} joueur${l.size > 1 ? 's' : ''}${l.prize ? ' · ' + l.prize : ''}`)),
        l.id === S.league ? h('span', { style: { color: 'var(--volt)' } }, icon('check')) : null)))
      : h('p.muted', 'Tu joues déjà dans la compétition globale. Crée ta clique pour défier tes potes : malus, espionnage et chambrage n\'existent qu\'entre membres d\'une même clique.'),
    h('div.row.gap', h('button.btn.grow', { onclick: () => { close(); createLeagueSheet(); } }, icon('plus', 18), 'Créer une clique'),
      h('button.btn.ghost.grow', { onclick: () => { close(); joinLeagueSheet(); } }, 'J\'ai un code')),
  ]);
}
export const bell = () => h('a.icon-btn', { href: '#/notifs', 'aria-label': `Notifications${S.state.unread ? ` (${S.state.unread} non lues)` : ''}` }, icon('bell', 22), S.state.unread ? h('span.dot', S.state.unread > 9 ? '9+' : S.state.unread) : null);
export const top = (title, { back, right } = {}) => h('header.top', back ? h('a.icon-btn', { href: back === true ? '#/pronos' : back, 'aria-label': 'Retour', onclick: (e) => { if (back === true && history.length > 1) { e.preventDefault(); history.back(); } } }, icon('back', 24)) : null, h('h1', title), right || null);

let token = 0, pollTimer = null;
async function render(keepScroll = false) {
  const my = ++token;
  const [name = 'pronos', ...args] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [view, tab] = ROUTES[name] || ROUTES.pronos;
  const root = $('#app');
  S.poll = null;
  $('#tabs > div').replaceChildren(...TABS.map(([r, label, ic]) => h('a' + (r === tab ? '.on' : ''), { href: '#/' + r, 'aria-current': r === tab ? 'page' : null }, icon(ic, 22), label)));
  if (!keepScroll) { root.replaceChildren(skeleton()); window.scrollTo(0, 0); }
  try {
    const node = await view({ args, refresh: () => render(true) });
    if (my !== token) return;
    root.replaceChildren(node);
  } catch (e) {
    if (my !== token) return;
    root.replaceChildren(top('Oups', { back: '#/pronos' }), empty('🧤', 'Ça n\'a pas marché', e.message, h('button.btn', { onclick: () => render() }, 'Réessayer')));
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
  let mode = 'register';
  const root = $('#app');
  const draw = () => {
    const name = h('input.input', { name: 'username', autocomplete: 'username', maxLength: 20, required: true, placeholder: 'Ton pseudo', autocapitalize: 'off' });
    const pass = h('input.input', { name: 'password', type: 'password', autocomplete: mode === 'register' ? 'new-password' : 'current-password', minLength: 6, required: true, placeholder: '6 caractères minimum' });
    const code = h('input.input', { name: 'code', placeholder: 'Facultatif', maxLength: 16, autocapitalize: 'characters', value: preview ? invite.code.toUpperCase() : '' });
    const btn = h('button.btn.block', { type: 'submit' }, mode === 'register' ? (preview ? `Rejoindre ${preview.name}` : 'Créer mon compte') : 'Me connecter');
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault(); btn.disabled = true;
      try {
        if (mode === 'register') await api('/auth/register', { method: 'POST', body: { username: name.value, password: pass.value, inviteCode: code.value || undefined, by: invite && invite.by ? Number(invite.by) : undefined } });
        else await api('/auth/login', { method: 'POST', body: { username: name.value, password: pass.value } });
        if (mode === 'register') clearInvite();
        await start();
      } catch (err) { fail(err); btn.disabled = false; }
    } }, field('Pseudo', name), field('Mot de passe', pass), mode === 'register' && !preview ? field('Code d\'invitation', code, 'Un pote t\'a invité ? Entre son code pour rejoindre sa clique.') : null, btn);
    root.replaceChildren(h('div.landing',
      h('div.brand', { html: lockupSvg(46) }),
      preview
        ? h('div.invite-h', h('h1', preview.inviter ? [h('em', preview.inviter), ' te défie.'] : ['Ta clique ', h('em', 't\'attend.')]),
          h('p.muted', 'Pronos Ligue 1 entre potes. Sans argent, avec beaucoup de mauvaise foi.'),
          h('div.invite-card.mt', h('div.small.muted', 'Tu es invité dans la clique'), h('div', { style: { font: '900 extra-condensed 31px/1.1 var(--disp)', letterSpacing: '-.03em', margin: '4px 0' } }, preview.name),
            preview.emojis && preview.emojis.length ? h('div', { style: { fontSize: '24px', letterSpacing: '2px', margin: '6px 0 2px' }, 'aria-hidden': 'true' }, preview.emojis.join(' ')) : null,
            h('div.small', `${preview.size} joueur${preview.size > 1 ? 's' : ''} ${preview.size > 1 ? 't\'attendent' : 't\'attend'}${preview.prize ? ' · À gagner : ' + preview.prize : ''}`),
            preview.next ? h('div.small.mt-s', `Prochaine journée : ${dayLabel(preview.next.kickoff).toLowerCase()}, ${hhmm(preview.next.kickoff)}. Pose tes ${preview.next.n} scores avant le coup d'envoi, personne ne les voit avant.`) : null,
            preview.forfeit ? h('div.small.mt-s', `😈 Le dernier : ${preview.forfeit}`) : null))
        : h('div', dead ? h('div.card.small', { style: { borderColor: 'var(--coral)', marginBottom: '14px' } }, 'Ce lien d\'invitation n\'existe plus. Demande-en un nouveau à ton pote, ou crée ton compte et entre son code plus tard.') : null, h('h1', 'Assume ', h('em', 'ton prono')),
          h('p.muted', 'Pronostique chaque journée de Ligue 1, grimpe au classement de ta clique et parie une bière avec tes potes. Zéro argent, juste l\'honneur (et un lot à la fin).')),
      preview ? null : h('div.feat',
        h('div', h('b', '1'), h('span', 'Crée ta clique, invite tes potes. Les pronos restent secrets jusqu\'au coup d\'envoi, puis tout le monde voit tout, en direct.')),
        h('div', h('b', '2'), h('span', '« Je te parie une bière » : défie un pote sur un match, le perdant régale et l\'ardoise s\'en souvient. Plus les malus, l\'espionnage et un duel chaque journée.')),
        h('div', h('b', '3'), h('span', 'Stats, cotes, palettes tactiques et scout IA pour décider en dix secondes. Après la journée, la Gazette de la clique raconte qui a brillé et qui a coulé.'))),
      h('div.card.mt', seg([['register', 'Créer un compte'], ['login', 'J\'ai déjà un compte']], mode, (v) => { mode = v; draw(); }), h('div.mt', form)),
      pub && pub.players >= 1000 ? h('p.center.small.muted.mt', `${num(pub.players)} joueurs · ${num(pub.leagues)} cliques`) : null,
      h('p.center.tiny.muted.mt', 'Jeu gratuit entre amis, sans mise d\'argent. En créant un compte, tu acceptes que ton pseudo et tes pronos soient visibles des autres joueurs après chaque coup d\'envoi.')));
  };
  draw();
}

async function start() {
  const invite = readInvite();
  try { await loadState(); } catch (e) {
    if (e.status === 401) { $('#tabs').hidden = true; return landing(invite); }
    $('#app').replaceChildren(empty('📡', 'Connexion impossible', e.message, h('button.btn', { onclick: () => location.reload() }, 'Réessayer')));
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
