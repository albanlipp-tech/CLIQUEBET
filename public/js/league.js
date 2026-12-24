// Clique privée : membres, invitation, lot, gage et cagnotte.
import { S, api, h, icon, toast, fail, sheet, confirmSheet, field, avatar, badge, empty, shareOrCopy, go, forgetMembers, plural, ago } from './lib.js';
import { top, loadState, setLeague } from './app.js';
import { ardoise } from './wagers.js';

// L'invitation passe par la page de présentation, visible sans compte ; son bouton transmet le code à l'app
export const inviteUrl = (l) => `${location.origin}/bienvenue?invite=${encodeURIComponent(l.code)}&by=${S.me.id}`;
const inviteText = (l) => `Rejoins « ${l.name} » sur Cliquebet : on pronostique la Ligue 1 entre potes, zéro argent${l.prize ? `, à gagner : ${l.prize}` : ''}. Tu as jusqu'au prochain coup d'envoi 👉`;
// Juste après la création : la clique ne vaut rien sans les potes, on propose le partage tout de suite
function readySheet(l) {
  const url = inviteUrl(l);
  sheet('Ta clique est prête', (close) => [
    h('p.muted', 'Il manque tes potes. Une clique devient vraiment drôle à partir de 4 : duels, malus, paris à la bière.'),
    h('div.invite-card', h('div.small.muted', 'Code de la clique'), h('div', { style: { font: '900 extra-condensed 41px/1.1 var(--disp)', letterSpacing: '.04em', margin: '4px 0' } }, l.code)),
    h('a.btn.block', { href: `https://wa.me/?text=${encodeURIComponent(`${inviteText(l)} ${url}`)}`, target: '_blank', rel: 'noopener noreferrer' }, 'Envoyer sur WhatsApp'),
    h('button.btn.block.ghost', { onclick: () => { close(); shareInvite(l); } }, icon('share', 18), 'Partager autrement ou copier le lien'),
  ]);
}
export function shareInvite(l) {
  if (!l) return createLeagueSheet();
  return shareOrCopy({ title: `Rejoins ${l.name} sur Cliquebet`, text: inviteText(l), url: inviteUrl(l) });
}

export function createLeagueSheet() {
  sheet('Créer ma clique', (close) => {
    const name = h('input.input', { maxLength: 40, required: true, placeholder: 'Les Potes du Dimanche' });
    const prize = h('input.input', { maxLength: 120, placeholder: 'Le maillot de son club' });
    const btn = h('button.btn.block', { type: 'submit' }, 'Créer et inviter mes potes');
    return h('form', { onsubmit: async (e) => {
      e.preventDefault(); btn.disabled = true;
      try { const r = await api('/leagues', { method: 'POST', body: { name: name.value, prize: prize.value } }); await loadState(); setLeague(r.id); forgetMembers(); close(); go(`#/clique/${r.id}`); const made = S.state.leagues.find((x) => x.id === r.id); if (made) readySheet(made); else toast('Clique créée. Invite tes potes !', 'ok'); }
      catch (err) { fail(err); btn.disabled = false; }
    } }, field('Nom de la clique', name), field('À gagner (facultatif)', prize, 'Le lot du grand gagnant en fin de saison. Tu pourras le changer.'), btn);
  });
}
export function joinLeagueSheet() {
  sheet('Rejoindre une clique', (close) => {
    const code = h('input.input', { maxLength: 16, required: true, placeholder: 'Code à 6 caractères', autocapitalize: 'characters', style: { textTransform: 'uppercase', letterSpacing: '.1em' } });
    const btn = h('button.btn.block', { type: 'submit' }, 'Rejoindre');
    return h('form', { onsubmit: async (e) => {
      e.preventDefault(); btn.disabled = true;
      try { const r = await api('/leagues/join', { method: 'POST', body: { code: code.value } }); await loadState(); setLeague(r.id); forgetMembers(); close(); go(`#/clique/${r.id}`); toast(r.already ? 'Tu es déjà dans cette clique.' : `Bienvenue dans ${r.name} !`, 'ok'); }
      catch (err) { fail(err); btn.disabled = false; }
    } }, field('Code d\'invitation', code, 'Demande-le au créateur de la clique, ou ouvre directement son lien.'), btn);
  });
}

const PAID = ['Pas encore', 'Dit avoir payé', 'Payé ✓'];
export async function leaguePage({ args, refresh }) {
  const id = Number(args[0]) || S.league;
  if (!id) return h('div', top('Ma clique'), empty('👥', 'Pas encore de clique', 'Crée la tienne ou rejoins celle d\'un pote avec son code.', h('div.row.gap', h('button.btn', { onclick: createLeagueSheet }, 'Créer'), h('button.btn.ghost', { onclick: joinLeagueSheet }, 'J\'ai un code'))));
  const [l, tab, fd] = await Promise.all([api(`/leagues/${id}`), ardoise(id, refresh).catch(() => null), api(`/leagues/${id}/feed`).catch(() => null)]);
  if (id !== S.league) setLeague(id);
  const me = l.members.find((m) => m.id === S.me.id);
  const save = async (body, msg) => { try { await api(`/leagues/${id}`, { method: 'PUT', body }); await loadState(); forgetMembers(); if (msg) toast(msg, 'ok'); refresh(); return true; } catch (e) { fail(e); return false; } };
  // Formulaire d'une feuille : elle ne se ferme qu'une fois l'enregistrement accepté par le serveur (sinon la saisie reste à l'écran)
  const submitThenClose = (close, body, msg) => async (e) => { e.preventDefault(); const b = e.currentTarget.querySelector('[type=submit]'); b.disabled = true; if (await save(body(), msg)) close(); else b.disabled = false; };
  const member = async (uid, body) => { try { await api(`/leagues/${id}/members/${uid}`, { method: 'PUT', body }); refresh(); } catch (e) { fail(e); } };
  const edit = (title, key, value, hint, max = 120) => sheet(title, (close) => {
    const input = h('input.input', { value: value || '', maxLength: max });
    return h('form', { onsubmit: submitThenClose(close, () => ({ [key]: input.value }), 'Enregistré') }, field(title, input, hint), h('button.btn.block', { type: 'submit' }, 'Enregistrer'));
  });
  const pot = l.pot, n = l.members.length;
  const wishSheet = () => sheet('Si je gagne, je veux…', (close) => {
    const other = h('input.input', { maxLength: 60, placeholder: 'Autre idée (≈ ' + pot.target + ' €)', value: l.wishes.some((w) => w.label === me.wish) ? '' : me.wish });
    return [h('div.list', l.wishes.map((w) => h('button.li', { onclick: () => { close(); member(S.me.id, { wish: w.label }); } }, h('span', { style: { fontSize: '22px' } }, w.emoji), h('span.grow', w.label), me.wish === w.label ? icon('check') : null))),
      h('form', { onsubmit: (e) => { e.preventDefault(); close(); member(S.me.id, { wish: other.value }); } }, field('Ou une autre envie', other), h('button.btn.block.ghost', { type: 'submit' }, 'Valider mon idée'))];
  });
  const others = S.state.leagues.filter((x) => x.id !== id);
  const inviteCard = h('div.card.hl.center', h('div.small.muted', 'Code d\'invitation'), h('div.code.mt-s', l.code), h('p.small.muted.mt-s', `${plural(n, 'joueur')} · ${l.maxSize} places`),
      h('button.btn.block.mt', { onclick: () => shareInvite(l) }, icon('share', 18), 'Inviter mes potes'),
      h('p.tiny.muted.mt-s', 'Le lien ouvre la clique directement : ton pote crée son compte et il est dedans.'));
  const p = fd && fd.posted;
  const late = p ? p.members.filter((m) => !m.done) : [];
  return h('div',
    top(l.name, { right: h('button.icon-btn', { 'aria-label': 'Inviter', onclick: () => shareInvite(l) }, icon('share', 22)) }),
    others.length ? h('div.row.gap-s.wrap', { style: { marginBottom: '10px' } }, others.map((x) => h('a.chip', { href: `#/clique/${x.id}`, onclick: () => setLeague(x.id) }, x.name)), h('button.chip', { onclick: createLeagueSheet }, '+ Nouvelle clique')) : null,
    n < 4 ? inviteCard : null,
    p ? h('div.card', h('div.row.between', h('b', `Journée ${p.matchday} : ${p.done === p.total ? 'tout le monde a posé' : `${p.done} sur ${p.total} ont posé`}`), h('a.chip', { href: `#/pronos/${p.matchday}` }, 'Mes pronos')),
      h('div.posted.mt-s', p.members.map((m) => h('span' + (m.done ? '.ok' : ''), { title: `${m.name} : ${m.n}/${p.matches}` }, avatar(m.emoji, 34, m.id), h('i', m.done ? '✓' : m.n ? `${m.n}/${p.matches}` : '…')))),
      late.length ? h('p.small.muted.mt-s', `${late.length > 3 ? `${late.slice(0, 3).map((m) => (m.id === S.me.id ? 'toi' : m.name)).join(', ')} et ${late.length - 3} de plus` : late.map((m) => (m.id === S.me.id ? 'toi' : m.name)).join(', ')} : toujours en retard. Personne ne voit les scores avant le coup d'envoi.`) : h('p.small.muted.mt-s', 'Tout est verrouillé au coup d\'envoi, puis chacun voit les pronos des autres.')) : null,
    fd && fd.items.length ? [h('div.sect', h('h2', 'Le fil de la clique')), h('div.list.feed', fd.items.map((it) => h(it.url ? 'a.li' : 'div.li', it.url ? { href: it.url } : {}, h('span', { style: { fontSize: '22px' } }, it.emoji), h('div.grow', h('div', it.text), it.sub ? h('div.tiny.muted', it.sub) : null), h('span.tiny.muted', ago(it.at)))))] : null,
    tab,
    h('div.sect', h('h2', 'L\'enjeu de la saison')),
    h('div.list',
      h(l.isOwner ? 'button.li' : 'div.li', l.isOwner ? { onclick: () => edit('À gagner', 'prize', l.prize, 'Le lot du grand gagnant.') } : {}, h('span', { style: { fontSize: '22px' } }, '🏆'), h('div.grow', h('div.small.muted', 'À gagner'), h('div', l.prize || (l.isOwner ? 'Ajoute un lot' : 'Pas encore défini'))), l.isOwner ? icon('next', 16) : null),
      h(l.isOwner ? 'button.li' : 'div.li', l.isOwner ? { onclick: () => edit('Gage du dernier', 'forfeit', l.forfeit, 'Ce que devra faire le dernier du classement. Restez bons joueurs.', 200) } : {}, h('span', { style: { fontSize: '22px' } }, '😈'), h('div.grow', h('div.small.muted', 'Gage du dernier'), h('div', l.forfeit || (l.isOwner ? 'Ajoute un gage' : 'Aucun gage'))), l.isOwner ? icon('next', 16) : null)),
    h('div.sect', h('h2', 'La cagnotte'), l.isOwner ? h('button', { onclick: () => sheet('Configurer la cagnotte', (close) => {
      const target = h('input.input', { type: 'number', min: 0, max: 2000, value: pot.target, inputMode: 'numeric' });
      const link = h('input.input', { type: 'url', value: pot.link, placeholder: 'https://…', maxLength: 300 });
      return h('form', { onsubmit: submitThenClose(close, () => ({ potTarget: Number(target.value), potLink: link.value }), 'Cagnotte mise à jour') },
        field('Budget du lot (€)', target, 'Autour de 70 € pour un maillot floqué. 0 pour désactiver la cagnotte.'), field('Lien de la cagnotte', link, 'Lydia, Leetchi, PayPal, Wero… Colle ici le lien de votre cagnotte en ligne.'), h('button.btn.block', { type: 'submit' }, 'Enregistrer'));
    }) }, 'Configurer') : null),
    pot.target ? h('div.card',
      h('div.row.between', h('div', h('div', { style: { font: '900 extra-condensed 41px/1 var(--disp)' } }, `${pot.target} €`), h('div.small.muted', `soit ${String(pot.share.toFixed(2)).replace('.', ',')} € par joueur`)), h('div', { style: { textAlign: 'right' } }, h('div', { style: { font: '900 extra-condensed 31px/1 var(--disp)', color: 'var(--volt)' } }, `${pot.paid}/${n}`), h('div.small.muted', 'ont payé'))),
      h('div.progress.mt', h('i', { style: { width: (n ? (pot.paid / n) * 100 : 0) + '%' } })),
      h('div.row.gap.mt', pot.link ? h('a.btn.sm.grow', { href: pot.link, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir la cagnotte') : h('span.small.muted.grow', l.isOwner ? 'Ajoute le lien de votre cagnotte en ligne avec « Configurer ».' : 'Le créateur n\'a pas encore ajouté le lien de la cagnotte.'),
        me ? h('button.btn.sm.ghost', { onclick: () => member(S.me.id, { paid: me.paid ? 0 : 1 }) }, me.paid ? 'Annuler « j\'ai payé »' : 'J\'ai payé') : null),
      h('button.li.mt', { style: { padding: '10px 0 0', borderTop: '1px solid var(--line)' }, onclick: wishSheet }, h('span', { style: { fontSize: '22px' } }, '🎁'), h('div.grow', h('div.small.muted', 'Si je gagne, je veux'), h('div', me && me.wish ? me.wish : 'Choisir mon lot')), icon('next', 16)),
      h('p.tiny.muted.mt', 'Cliquebet ne touche à aucun euro et ne prend aucune commission : l\'argent passe par le service de cagnotte que vous choisissez, l\'app suit seulement qui a payé et ce que veut le gagnant.'))
      : h('div.card.small.muted', 'Pas de cagnotte dans cette clique.'),
    h('div.sect', h('h2', n > 1 ? `Les ${n} joueurs` : '1 joueur (toi)')),
    h('div.list', l.members.map((m) => h('div.li', h('a', { href: `#/joueur/${m.id}` }, avatar(m.emoji, 38, m.id)),
      h('a.grow', { href: `#/joueur/${m.id}` }, h('div.row.gap-s', h('b', m.username), m.id === l.ownerId ? h('span.chip', 'créateur') : null, m.favTeam ? badge(m.favTeam, 18) : null),
        h('div.tiny.muted.ellip', [m.wish ? `🎁 ${m.wish}` : null, m.recruits ? `a recruté ${plural(m.recruits, 'joueur')}` : null].filter(Boolean).join(' · ') || 'N\'a pas encore choisi son lot')),
      pot.target ? (l.isOwner && m.paid ? h('button.chip' + (m.paid === 2 ? '.volt' : '.gold'), { onclick: () => member(m.id, { paid: m.paid === 2 ? 1 : 2 }), 'aria-label': `Paiement de ${m.username} : ${PAID[m.paid]}` }, m.paid === 2 ? 'Payé ✓' : 'Confirmer ?') : h('span.chip' + (m.paid === 2 ? '.volt' : m.paid ? '.gold' : ''), PAID[m.paid])) : null,
      l.isOwner && m.id !== S.me.id ? h('button.icon-btn', { 'aria-label': `Retirer ${m.username}`, style: { width: '36px', height: '36px', color: 'var(--mu)' }, onclick: () => confirmSheet(`Retirer ${m.username} ?`, 'Il quitte la clique mais garde son compte et ses points dans la compétition globale.', 'Retirer', async () => { await api(`/leagues/${id}/members/${m.id}`, { method: 'DELETE' }); forgetMembers(); refresh(); }, true) }, icon('x', 16)) : null))),
    n >= 4 ? h('div.mt', inviteCard) : null,
    h('div.row.gap.mt', h('a.btn.sm.ghost.grow', { href: '#/classement', onclick: () => setLeague(id) }, 'Classement'), h('a.btn.sm.ghost.grow', { href: `#/saison`, onclick: () => setLeague(id) }, 'Paris de saison')),
    l.isOwner ? h('div.list.mt', h('button.li', { onclick: () => edit('Nom de la clique', 'name', l.name, '', 40) }, h('span.grow', 'Renommer la clique'), icon('next', 16)),
      h('button.li', { onclick: () => confirmSheet('Changer le code ?', 'L\'ancien code et les anciens liens d\'invitation ne fonctionneront plus.', 'Nouveau code', () => save({ regenerateCode: true }, 'Nouveau code généré')) }, h('span.grow', 'Générer un nouveau code'), icon('next', 16))) : null,
    h('button.btn.block.line.mt', { onclick: () => confirmSheet('Quitter la clique ?', l.isOwner && n > 1 ? 'La clique sera confiée au membre le plus ancien. Tu gardes tes points dans la compétition globale.' : n === 1 ? 'Tu es le dernier membre : la clique sera supprimée.' : 'Tu gardes ton compte et tes points dans la compétition globale.', 'Quitter', async () => { await api(`/leagues/${id}/members/${S.me.id}`, { method: 'DELETE' }); await loadState(); forgetMembers(); go('#/moi'); }, true) }, 'Quitter la clique'));
}
