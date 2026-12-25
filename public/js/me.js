// Moi : profil, club de cœur, cliques, réglages des notifications, widget, paris de saison, règles, admin.
import { fanPack, fanOn, applyFan, S, api, h, icon, toast, fail, sheet, confirmSheet, field, avatar, badge, empty, seg, tile, nth, num, plural, pts, shortDate, dayLabel, hhmm, go, leagueQ, currentLeague } from './lib.js';
import { top, bell, loadState, setLeague } from './app.js';
import { pushStatus, enablePush, disablePush, isIos } from './push.js';
import { createLeagueSheet, joinLeagueSheet } from './league.js';
import { medal } from './awards.js';

const sw = (on, onchange, label) => h('button.switch' + (on ? '.on' : ''), { role: 'switch', 'aria-checked': String(on), 'aria-label': label, onclick: (e) => { const b = e.currentTarget; const v = !b.classList.contains('on'); b.classList.toggle('on', v); b.setAttribute('aria-checked', String(v)); onchange(v); } }, h('i'));
const row = (left, title, sub, right, props = {}) => h(props.href ? 'a.li' : props.onclick ? 'button.li' : 'div.li', props, left, h('div.grow', h('div', title), sub ? h('div.tiny.muted', sub) : null), right || null);
const teamsSorted = () => [...S.teams.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));

// Choisir son club de cœur (définitif pour la saison)
export function favTeamSheet(after) {
  const c = S.state.config;
  sheet('Ton club de cœur', (close) => [
    h('p.small.muted', `Tu connais ton club mieux que personne : chaque score exact sur un de ses matchs te rapporte ${pts(c.fanBonus)} points. Et quand il affronte le club d'un membre de ta clique, c'est le derby : le meilleur prono prend ${c.derbyStake} points à l'autre.`),
    h('p.small.muted.mt-s', 'En prime, ton app s\'habille à ses couleurs et parle sa langue : surnoms, cri de ralliement, nom des derbys.'),
    h('p.small.mt-s', { style: { color: 'var(--gold)' } }, 'Le choix est définitif pour toute la saison.'),
    h('div.team-grid.mt', teamsSorted().map((t) => h('button', { onclick: () => confirmSheet(`${t.name}, pour toute la saison ?`, 'Tu ne pourras plus changer de club de cœur avant la saison prochaine.', 'Je confirme', async () => { await api('/profile', { method: 'PUT', body: { favTeam: t.id } }); await loadState(); close(); const p = fanPack(t.id); toast(p ? `${p.cry} Ton app passe aux couleurs ${p.de}.` : `Allez ${t.name} !`, 'ok'); if (after) after(); }) }, badge(t.id, 40), h('span', t.name), fanPack(t.id) ? h('small', fanPack(t.id).fans) : null))),
  ]);
}

const PUSH_TXT = {
  on: ['Notifications activées sur cet appareil', 'Tu choisis ci-dessous celles que tu gardes.'],
  off: ['Notifications désactivées sur cet appareil', 'Active-les pour ne plus oublier un prono.'],
  denied: ['Notifications bloquées', 'Autorise Cliquebet dans les réglages de ton navigateur ou de ton téléphone.'],
  install: ['Installe l\'app pour recevoir les notifications', 'Sur iPhone : bouton Partager, puis « Sur l\'écran d\'accueil ». Ouvre ensuite Cliquebet depuis l\'icône.'],
  unsupported: ['Notifications indisponibles sur ce navigateur', 'Tu retrouves tout dans la cloche en haut de l\'écran.'],
};

export async function mePage({ refresh }) {
  const st = S.state, me = S.me, c = st.config;
  const ps = await pushStatus();
  // Statut et médailles : le résumé de la vitrine, juste sous l'identité
  const aw = await api('/awards?peek=1').catch(() => null);
  const statusBox = aw ? h('a.card.row.gap.mt-s', { href: '#/medailles' }, h('span.status-emoji', { style: { width: '52px', height: '52px', fontSize: '28px', borderRadius: '16px' } }, aw.status.emoji),
    h('div.grow', h('b', aw.status.name), h('div.small.muted', aw.status.next ? `${aw.status.stars} étoile${aw.status.stars > 1 ? 's' : ''} · encore ${aw.status.next.missing} pour ${aw.status.next.name}` : `${aw.status.stars} étoiles · le sommet`),
      h('div.row.gap-s.mt-s', aw.medals.filter((m) => m.tier).sort((x, y) => (y.at || '').localeCompare(x.at || '')).slice(0, 5).map((m) => medal(m, 30)), h('span.tiny.muted', `${aw.medals.filter((m) => m.tier).length}/${aw.medals.length} médailles`))), icon('next', 18)) : null;
  const prefs = { ...me.prefs };
  const savePrefs = async () => { try { await api('/profile', { method: 'PUT', body: { prefs } }); S.me.prefs = { ...prefs }; } catch (e) { fail(e); } };
  const NOTIF_SUB = { remind: '2 h avant le coup d\'envoi, seulement s\'il te manque un prono', goals: 'À chaque but : le score, ce que vaut ton prono et ta place en direct', results: 'À la fin de chaque match, avec tes points', recap: 'Après le dernier match : ton gain, la clique, le général', league: 'Un pote rejoint ta clique, un malus te tombe dessus' };
  const profile = () => sheet('Mon profil', (close) => {
    const name = h('input.input', { value: me.username, maxLength: 20, required: true });
    let emoji = me.emoji;
    // Photo de profil : recadrée en carré et réduite à 256 px dans le navigateur avant l'envoi
    const preview = h('div');
    const paint = () => preview.replaceChildren(avatar(emoji, 84, me.id));
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Choisir une photo de profil', onchange: async () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      try {
        const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(f));
        const side = Math.min(bmp.width, bmp.height), c = document.createElement('canvas');
        c.width = c.height = 256;
        c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
        const r = await api('/profile/photo', { method: 'PUT', body: { image: c.toDataURL('image/jpeg', 0.86) } });
        S.state.photos[me.id] = r.photo; me.photo = r.photo;
        paint(); drop.hidden = false; refresh(); toast('Photo mise à jour', 'ok');
      } catch (err) { if (err && err.status !== undefined) fail(err); else toast('Cette image ne peut pas être lue. Essaie une photo JPEG ou PNG.'); }
    } });
    const drop = h('button.btn.sm.line', { type: 'button', hidden: !S.state.photos[me.id], onclick: async () => { try { await api('/profile/photo', { method: 'DELETE' }); delete S.state.photos[me.id]; me.photo = null; paint(); drop.hidden = true; refresh(); toast('Photo retirée', 'ok'); } catch (err) { fail(err); } } }, 'Retirer');
    paint();
    const grid = h('div.emoji-grid', st.emojis.map((e) => h('button' + (e === emoji ? '.on' : ''), { type: 'button', 'aria-label': `Avatar ${e}`, onclick: (ev) => { emoji = e; grid.querySelectorAll('button').forEach((b) => b.classList.remove('on')); ev.currentTarget.classList.add('on'); } }, e)));
    return h('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('/profile', { method: 'PUT', body: { username: name.value, emoji } }); await loadState(); close(); refresh(); toast('Profil mis à jour', 'ok'); } catch (err) { fail(err); } } },
      h('div.photo-edit', preview, h('div', h('div.row.gap-s', h('button.btn.sm.ghost', { type: 'button', onclick: () => file.click() }, icon('camera', 16), S.state.photos[me.id] ? 'Changer de photo' : 'Ajouter une photo'), drop), h('p.tiny.muted.mt-s', 'Visible uniquement par les membres de tes cliques. Dans le classement général, les autres joueurs voient ton emoji.')), file),
      field('Pseudo', name), h('div.field', h('span', 'Emoji (affiché sans photo et aux joueurs hors de tes cliques)'), grid), h('button.btn.block', { type: 'submit' }, 'Enregistrer'));
  });
  const password = () => sheet('Changer de mot de passe', (close) => {
    const cur = h('input.input', { type: 'password', required: true, autocomplete: 'current-password' }), nw = h('input.input', { type: 'password', required: true, minLength: 6, autocomplete: 'new-password' });
    return h('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('/profile', { method: 'PUT', body: { currentPassword: cur.value, newPassword: nw.value } }); close(); toast('Mot de passe changé', 'ok'); } catch (err) { fail(err); } } },
      field('Mot de passe actuel', cur), field('Nouveau mot de passe', nw, '6 caractères minimum.'), h('button.btn.block', { type: 'submit' }, 'Changer'));
  });
  const widget = () => sheet('Widget iPhone', (close) => {
    const out = h('div');
    const make = async () => { try { const r = await api('/widget-token', { method: 'POST' }); out.replaceChildren(h('p.small.muted', 'Ta clé (affichée une seule fois) :'), h('div.code', { style: { fontSize: '13px', letterSpacing: 0, wordBreak: 'break-all', userSelect: 'all' } }, r.token), h('button.btn.block.ghost.mt-s', { onclick: async () => { try { await navigator.clipboard.writeText(r.token); toast('Clé copiée', 'ok'); } catch { toast('Sélectionne la clé pour la copier.'); } } }, icon('copy', 16), 'Copier la clé')); } catch (e) { fail(e); } };
    return [h('p.small.muted', 'Un widget sur ton écran d\'accueil avec le prochain match à pronostiquer et le temps restant. Un appui ouvre le prono express.'),
      h('ol.small', { style: { paddingLeft: '18px', margin: '12px 0', lineHeight: 1.6 } }, h('li', 'Installe l\'app gratuite Scriptable depuis l\'App Store.'), h('li', 'Crée un script et colle le fichier widget/cliquebet-widget.js fourni avec l\'app.'), h('li', 'Génère ta clé ci-dessous et colle-la dans le script avec l\'adresse du site.'), h('li', 'Ajoute un widget Scriptable sur ton écran d\'accueil et choisis ce script.')),
      h('button.btn.block', { onclick: make }, 'Générer ma clé de widget'), out,
      h('button.btn.block.line.mt-s', { onclick: async () => { try { await api('/widget-token', { method: 'DELETE' }); toast('Clé révoquée', 'ok'); close(); } catch (e) { fail(e); } } }, 'Révoquer ma clé'),
      h('p.tiny.muted.mt', 'La clé donne seulement accès à tes pronos, jamais à ton mot de passe. iOS ne permet pas de saisir un score directement dans un widget web : le widget ouvre l\'écran de prono express.')];
  });
  return h('div',
    h('header.top', h('h1', 'Moi'), bell()),
    h('button.card.row.gap', { style: { width: '100%', textAlign: 'left' }, onclick: profile }, avatar(me.emoji, 56, me.id), h('div.grow', h('h2', me.username), h('div.small.muted', st.global.rank ? `${nth(st.global.rank)} sur ${num(st.global.players)} joueurs · ${st.global.total} pts` : `${num(st.global.players)} joueurs`)), icon('next', 18)),
    statusBox,
    h('div.sect', h('h2', 'Mon club de cœur')),
    me.favTeam ? [h('a.card.row.gap' + (fanOn() && fanPack() ? '.fancard' : ''), { href: `#/equipe/${me.favTeam}` }, badge(me.favTeam, 52), h('div.grow', h('b', fanOn() && fanPack() ? `Supporter ${fanPack().de}` : S.teams.get(me.favTeam).name), fanOn() && fanPack() ? h('div.small.club-ink', `${fanPack().cry} Avec ${fanPack().fans}, ${fanPack().at} comme à l'extérieur.`) : null, h('div.small.muted', `${pts(c.fanBonus)} pts sur chaque score exact de ses matchs · derby à ${c.derbyStake} pts contre les clubs de ta clique`)), h('span.chip.gold', '❤️')),
      fanPack() ? h('div.list.mt-s', row(h('span', { style: { fontSize: '20px' } }, '🎨'), 'Mode supporter', 'L\'app aux couleurs et dans la langue de ton club', sw(fanOn(), (v) => { try { localStorage.setItem('cb_fan', v ? 'on' : 'off'); } catch { /* ignore */ } applyFan(); refresh(); }, 'Mode supporter'))) : null,
      fanOn() && fanPack() && fanPack().p ? h('details.card.mt-s.parler', h('summary', h('span', { style: { fontSize: '20px' } }, '🗣️'), h('div.grow', h('b', 'Ici, on cause local'), h('div.small.muted', `${fanPack().p.lang[0].toUpperCase() + fanPack().p.lang.slice(1)} · « ${fanPack().p.hello} »`)), icon('next', 16)),
        h('dl.lex', fanPack().p.words.map(([w, d]) => [h('dt', w), h('dd', d)])), h('p.tiny.muted.mt-s', 'L\'app glisse ces mots dans ses messages : rappels, pronos enregistrés, résultats. Une expression sonne faux ? Dis-le à l\'administrateur, le lexique se corrige.')) : null]
      : h('div.card.hl', h('h3', 'Choisis ton club'), h('p.small.muted.mt-s', `Bonus supporter : ${pts(c.fanBonus)} points sur chaque score exact de ton club. Et un derby à ${c.derbyStake} points chaque fois qu'il croise le club d'un pote.`), h('button.btn.block.mt', { onclick: () => favTeamSheet(refresh) }, 'Choisir mon club de cœur')),
    h('div.sect', h('h2', 'Mes cliques'), h('span.small.muted', `${st.leagues.length}/${c.maxLeaguesPerUser}`)),
    st.leagues.length ? h('div.list', st.leagues.map((l) => row(h('span', { style: { fontSize: '22px' } }, l.id === S.league ? '✅' : '👥'), l.name, `${plural(l.size, 'joueur')}${l.prize ? ' · 🏆 ' + l.prize : ''}`, icon('next', 16), { href: `#/clique/${l.id}`, onclick: () => setLeague(l.id) }))) : h('div.card.small.muted', 'Tu joues pour l\'instant dans la compétition globale. Crée une clique pour défier tes potes.'),
    h('div.row.gap.mt-s', h('button.btn.sm.grow', { onclick: createLeagueSheet }, icon('plus', 16), 'Créer une clique'), h('button.btn.sm.ghost.grow', { onclick: joinLeagueSheet }, 'J\'ai un code')),
    h('div.sect', h('h2', 'La saison')),
    h('div.list', row(icon('chart', 20), 'Stats Ligue 1', 'Classement, forme, domicile et extérieur, tendances', icon('next', 16), { href: '#/stats' }), row(h('span', { style: { fontSize: '22px' } }, '🔮'), 'Paris de saison', st.seasonLocked ? 'Verrouillés : suis tes points' : st.seasonBetsDone ? 'Remplis. Modifiables jusqu\'à la date limite' : 'À remplir : podium, relégables, buteur…', st.seasonBetsDone || st.seasonLocked ? icon('next', 16) : h('span.chip.coral', 'À faire'), { href: '#/saison' }),
      row(h('span', { style: { fontSize: '22px' } }, '📖'), 'Règles et barème', 'Points, bonus, malus, espionnage, derbys, duels', icon('next', 16), { href: '#/regles' })),
    h('div.sect', h('h2', 'Notifications')),
    h('div.card', h('div.row.gap', h('div.grow', h('b', PUSH_TXT[ps][0]), h('div.small.muted', PUSH_TXT[ps][1])), ps === 'on' || ps === 'off' ? sw(ps === 'on', async (v) => { try { if (v) { await enablePush(); toast('Notifications activées', 'ok'); } else await disablePush(); } catch (e) { fail(e); } refresh(); }, 'Notifications sur cet appareil') : null),
      ps === 'on' ? h('button.btn.sm.ghost.mt', { onclick: () => api('/push/test', { method: 'POST' }).then(() => toast('Notification de test envoyée', 'ok')).catch(fail) }, 'Envoyer un test') : null,
      ps === 'install' && isIos() ? h('p.tiny.muted.mt-s', 'Apple n\'autorise les notifications web que pour les apps ajoutées à l\'écran d\'accueil (iOS 16.4 ou plus récent).') : null),
    h('div.list.mt-s', Object.entries(st.notifTypes).map(([k, label]) => row(null, label, NOTIF_SUB[k], sw(prefs[k] !== false, (v) => { prefs[k] = v; savePrefs(); }, label)))),
    h('p.tiny.muted.mt-s', 'Ces réglages valent pour tous tes appareils. Une notification coupée reste lisible dans la cloche.'),
    h('div.sect', h('h2', 'Réglages')),
    h('div.list', row(icon('time', 20), 'Widget iPhone', 'Le prochain prono sur ton écran d\'accueil', icon('next', 16), { onclick: widget }), row(icon('lock', 20), 'Mot de passe', null, icon('next', 16), { onclick: password }),
      me.isAdmin ? row(icon('gear', 20), 'Administration', 'Résultats, cotes, diffuseurs, joueurs', icon('next', 16), { href: '#/admin' }) : null),
    h('button.btn.block.line.mt', { onclick: async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); location.href = '/'; } }, 'Me déconnecter'),
    h('button.btn.block.mt-s', { style: { background: 'none', color: 'var(--mu)', fontWeight: 500, fontSize: '14px' }, onclick: () => sheet('Supprimer mon compte', (close) => { const pw = h('input.input', { type: 'password', required: true, autocomplete: 'current-password' }); return h('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('/profile', { method: 'DELETE', body: { password: pw.value } }); close(); location.href = '/'; } catch (err) { fail(err); } } }, h('p.small.muted', 'Ton compte, tes pronos et tes points sont effacés définitivement. Les cliques que tu as créées sont confiées à un autre membre.'), field('Confirme avec ton mot de passe', pw), h('button.btn.block.danger', { type: 'submit' }, 'Supprimer définitivement')); }) }, 'Supprimer mon compte'),
    h('p.tiny.muted.center.mt', 'Cliquebet est un jeu de pronostics gratuit entre amis, sans mise d\'argent. Les cotes sont affichées à titre indicatif.'));
}

// --- Paris de saison -----------------------------------------------------------
export async function seasonPage({ refresh }) {
  const s = await api(`/season${leagueQ()}`);
  const P = s.points, teams = teamsSorted(), reg = new Set(s.regulars);
  const mine = { relegated: [null, null, null], ...(s.mine || {}) };
  const det = (s.myScore && s.myScore.detail) || {};
  const sel = (key, list, value, idx) => h('select.input', { disabled: s.locked, 'aria-label': key, onchange: (e) => { const v = e.target.value ? Number(e.target.value) : null; if (idx != null) mine.relegated[idx] = v; else mine[key] = v; } }, h('option', { value: '' }, 'Choisir une équipe'), list.map((t) => h('option', { value: t.id, selected: t.id === value }, t.name)));
  const got = (k) => (s.locked && det[k] != null ? h('span.chip' + (det[k] ? '.volt' : ''), det[k] ? pts(det[k]) : (s.closed ? '0' : '–')) : null);
  const line = (label, ptsTxt, control, k) => h('div.field', h('span.row.between', h('span', label), h('span.row.gap-s', h('span.tiny.muted', ptsTxt), got(k))), control);
  const txt = (key, list, ph) => { const id = 'dl-' + key; return [h('input.input', { value: mine[key] || '', maxLength: 40, placeholder: ph, disabled: s.locked, list: id, oninput: (e) => { mine[key] = e.target.value; } }), h('datalist', { id }, (list || []).map((p) => h('option', { value: p.name })))]; };
  const save = async () => { try { await api('/season/bets', { method: 'PUT', body: mine }); await loadState(); toast('Paris de saison enregistrés', 'ok'); refresh(); } catch (e) { fail(e); } };
  const tn = (id) => (id ? S.teams.get(id).abbr : '–');
  // Tableau des paris de la clique : défilement horizontal dans son conteneur, avec un indice quand des colonnes sont masquées
  let seasonScroll = null, seasonHint = null;
  setTimeout(() => { if (seasonScroll && seasonHint) seasonHint.hidden = seasonScroll.scrollWidth <= seasonScroll.clientWidth + 1; }, 0);
  return h('div',
    top('Paris de saison', { back: '#/moi' }),
    h('div.card.hl', s.locked ? h('div', h('b', s.closed ? 'Saison terminée : verdict final' : 'Paris verrouillés'), h('p.small.muted.mt-s', s.closed ? `Tu marques ${plural(s.myScore.total, 'point')} avec tes paris de saison.` : `Au classement actuel, tes paris vaudraient ${plural(s.myScore.total, 'point')}. Les points sont attribués à la fin du championnat.`))
      : h('div', h('b', s.lock ? `À valider avant le ${dayLabel(s.lock).toLowerCase()} à ${hhmm(s.lock)}` : 'Ouverts'), h('p.small.muted.mt-s', 'Des points en plus, attribués en fin de saison. Personne ne voit tes paris avant le verrouillage.'))),
    h('div.sect', h('h2', 'Le podium')),
    h('div.card', line('Champion', `${P.champion} pts`, sel('champion', teams, mine.champion), 'champion'), line('2e', `${P.second} pts`, sel('second', teams, mine.second), 'second'), line('3e', `${P.third} pts`, sel('third', teams, mine.third), 'third'), h('p.tiny.muted', `Bonne équipe sur le podium mais à la mauvaise place : ${P.podium_misplaced} pts.`)),
    h('div.sect', h('h2', 'Les relégables'), h('span.small.muted', `${P.relegated} pts par équipe`)),
    h('div.card', [0, 1, 2].map((i) => line(`Relégable ${i + 1}`, '', sel('relegated', teams, mine.relegated[i], i), 'relegated' + i)), h('p.tiny.muted', 'Les trois dernières places du classement final (barragiste compris).')),
    h('div.sect', h('h2', 'Les joueurs')),
    h('div.card', line('Meilleur buteur', `${P.scorer} pts`, txt('scorer', s.leaders && s.leaders.scorers, 'Nom du joueur'), 'scorer'), line('Meilleur passeur', `${P.assist} pts`, txt('assist', s.leaders && s.leaders.assists, 'Nom du joueur'), 'assist')),
    h('div.sect', h('h2', 'Flop et surprise')),
    h('div.card', line('Flop de la saison', `${P.flop} pts`, sel('flop', teams.filter((t) => reg.has(t.id)), mine.flop), 'flop'), h('p.tiny.muted', { style: { marginTop: '-6px', marginBottom: '12px' } }, 'Un habitué du top 5 qui finit hors du top 5.'),
      line('Surprise de la saison', `${P.surprise} pts`, sel('surprise', teams.filter((t) => !reg.has(t.id)), mine.surprise), 'surprise'), h('p.tiny.muted', { style: { marginTop: '-6px' } }, 'Une équipe qui n\'est pas une habituée du top 5 et qui finit dans le top 5.')),
    s.locked ? null : h('button.btn.block.mt', { onclick: save }, 'Enregistrer mes paris de saison'),
    s.all ? [h('div.sect', h('h2', 'Les paris de la clique'), h('span.small.muted', (currentLeague() || {}).name || '')),
      h('div.card', { style: { padding: '4px 8px' } }, seasonScroll = h('div.t-scroll', { tabIndex: 0, role: 'region', 'aria-label': 'Les paris de la clique, tableau à faire défiler horizontalement' }, h('table.t', h('thead', h('tr', h('th', 'Joueur'), h('th', '1er'), h('th', '2e'), h('th', '3e'), h('th', 'Relég.'), h('th', 'Flop'), h('th', 'Surpr.'), h('th', 'Pts'))),
        h('tbody', s.all.map((u) => { const b = u.bets || { relegated: [] }; return h('tr' + (u.userId === S.me.id ? '.me' : ''), h('td', h('span.row.gap-s', avatar(u.emoji, 22, u.userId), h('span.ellip', { style: { maxWidth: '80px' } }, u.name))), h('td', tn(b.champion)), h('td', tn(b.second)), h('td', tn(b.third)), h('td', (b.relegated || []).map(tn).join(' ')), h('td', tn(b.flop)), h('td', tn(b.surprise)), h('td.strong', u.score ? u.score.total : 0)); })))),
        seasonHint = h('p.tiny.muted.center', { hidden: true, style: { padding: '6px 0 4px' } }, '← Fais glisser le tableau pour voir toutes les colonnes →')),
      // Pseudo au-dessus, buteur et passeur en dessous : rien ne se chevauche sur un petit écran
      h('div.list.mt-s', s.all.filter((u) => u.bets && (u.bets.scorer || u.bets.assist)).map((u) => h('div.li', avatar(u.emoji, 28, u.userId), h('div.grow', h('div.small.ellip', u.name), h('div.tiny.muted', `⚽ ${u.bets.scorer || '–'} · 🎯 ${u.bets.assist || '–'}`)))))]
      : S.league && !s.locked ? h('p.small.muted.center.mt', 'Les paris de ta clique seront dévoilés au verrouillage.') : null);
}

// --- Règles ------------------------------------------------------------------
export async function rulesPage() {
  const c = S.state.config, P = c.seasonPoints;
  const rule = (emoji, title, ...text) => h('div.card.mt-s', h('div.row.gap', h('span', { style: { fontSize: '26px' } }, emoji), h('div.grow', h('b', title), text.map((t) => h('p.small.muted', { style: { marginTop: '4px' } }, t)))));
  const scale = (p, label, ex, cls) => h('div.row.gap', { style: { padding: '8px 0' } }, h('span.pick.' + cls, h('b', `${p} pt${p > 1 ? 's' : ''}`)), h('div.grow', h('div', label), h('div.tiny.muted', ex)));
  return h('div',
    top('Règles du jeu', { back: '#/moi' }),
    h('div.card', h('h3', 'Le barème'), h('p.small.muted.mt-s', 'Exemple : le match se termine sur 2-1.'),
      scale(1, 'Bon résultat', 'Tu avais mis 1-0 ou 3-0 : le bon vainqueur.', 'k-result'), scale(2, 'Bon écart', 'Tu avais mis 1-0 ou 3-2 : le bon vainqueur avec le bon écart de buts. Un nul trouvé sans le score exact vaut aussi 2.', 'k-diff'),
      scale(3, 'Score exact', 'Tu avais mis 2-1.', 'k-exact'), scale(5, 'Score exact contre la cote', `Tu as le score exact et la cote de ce résultat était d'au moins ${String(c.upsetOdds.toFixed(2)).replace('.', ',')}.`, 'k-upset')),
    c.daringOdds || c.wildGoals ? h('div.sect', h('h2', 'Les paris osés paient')) : null,
    c.daringOdds ? rule('🎲', 'Prime d\'audace', `Tu annonces le bon vainqueur (ou le nul) alors que sa cote était d'au moins ${String(c.daringOdds.toFixed(2)).replace('.', ',')} : +1 point, en plus de tes points.${c.daringOdds2 ? ` Cote d'au moins ${String(c.daringOdds2.toFixed(2)).replace('.', ',')} : +2 points.` : ''} Le score exact contre la cote vaut déjà 5 points${c.daringOdds2 ? ` (et 6 à partir de ${String(c.daringOdds2.toFixed(2)).replace('.', ',')})` : ''}. La prime n'est pas doublée par le bonus ×2 et ne s'applique pas à un prono changé à la mi-temps.`) : null,
    c.wildGoals ? rule('🤯', 'Score fou', `Tu trouves le score exact d'un match à ${c.wildGoals} buts ou plus (3-2, 4-1, 3-3…) : +1 point.`) : null,
    h('div.sect', h('h2', 'Tes jokers')),
    rule('⚡', `Bonus ×2 : ${c.bonusPerMatchday} par journée`, 'Posé sur un match, il double tes points si tu trouves le score exact (6 ou 10 points). Sinon, il ne change rien.'),
    rule('💣', `Malus : ${c.malusPerMatchday} par journée`, `Si tu trouves le score exact du match où tu l'as posé, tous les autres membres de ta clique perdent ${c.malusPenalty} points. Il ne joue qu'entre vous, pas dans la compétition globale.`),
    c.halftimeChange ? rule('🔄', 'Coaching de mi-temps : 1 par journée', 'Pendant la mi-temps d\'un match, tu peux changer ton prono sur ce match, une seule fois sur toute la journée. Il faut avoir pronostiqué avant le coup d\'envoi. Ton bonus ×2 et ton malus restent posés. Un prono changé à la pause rapporte 3 points au plus pour le score exact (jamais les 5 points « contre la cote »), et ta clique est prévenue.') : null,
    rule('🕵️', `Espionnage : ${c.spiesPerSeason} par saison`, 'Vois avant le coup d\'envoi tous les pronos d\'un joueur de ta clique sur une journée. Lui ne le saura pas.'),
    h('div.sect', h('h2', 'Ce qui rend ta clique unique')),
    rule('❤️', 'Club de cœur', `Choisis ton club une fois pour la saison : chaque score exact sur un de ses matchs te rapporte ${pts(c.fanBonus)} points.`),
    rule('🔥', 'Derby de clochers', `Quand ton club de cœur affronte celui d'un membre de ta clique, celui qui fait le meilleur prono sur ce match prend ${c.derbyStake} points à l'autre. À plusieurs supporters par club, on compare la moyenne des deux camps.`),
    rule('🎨', 'Mode supporter', 'Une fois ton club de cœur choisi, l\'app s\'habille à ses couleurs et parle sa langue : surnoms, cri de ralliement, stade, nom des grandes affiches. Tes rappels et le coach IA suivent aussi. Tu peux le couper dans Moi.'),
    rule('🍺', 'Paris de potes', 'Parie une bière, un kebab, un repas ou une corvée avec un membre de ta clique, sur un match ou sur toute la journée. Il doit accepter avant le coup d\'envoi. Celui qui marque le moins de points régale, et la dette reste sur l\'ardoise jusqu\'à ce que le gagnant la déclare réglée. Aucun argent ne passe par l\'app.'),
    rule('⚔️', 'Championnat des duels', 'Chaque journée, tu affrontes un membre de ta clique : le meilleur total de la journée gagne (3 points la victoire, 1 le nul). Un deuxième classement, en plus des points, qui garde tout le monde en course jusqu\'au bout.'),
    rule('📺', 'Je regarde le match', 'Pendant un match, dis à ta clique où tu le regardes : devant la télé, au stade ou au bar. Tu vois qui est devant le même match que toi.'),
    rule('⏱️', 'Synchro télé, zéro spoiler', 'Ta télé a du retard sur le direct ? Indique la minute et la seconde affichées à l\'écran : l\'app se cale dessus. Score, fil du match et notifications de but arrivent quand ta télé les montre, pas avant. Le verrouillage des pronos, lui, reste à l\'heure réelle du coup d\'envoi.'),
    rule('🏅', 'Statut et médailles', 'Chaque palier de médaille (bronze, argent, or, platine) vaut une étoile. Les étoiles font monter ton statut, de Recrue à Légende de la clique. Scores exacts, paris osés, séries sans oubli, duels, paris de potes tenus, matchs regardés : tout compte. Ta vitrine est dans Moi, et ta clique la voit sur ton profil.'),
    rule('📊', 'Ma journée en chiffres', 'Après chaque journée, le bilan te donne ton titre du week-end et tes stats : pronos gagnants, exacts, osés, ratés, oubliés, duels. Une carte prête à partager en story met en avant ce que tu as réussi.'),
    rule('🤖', 'Le Coach joue aussi', 'L\'algorithme de l\'app pose son prono sur chaque match, dévoilé au coup d\'envoi. Bats la machine.'),
    rule('🗞️', 'La Gazette', 'Après chaque journée, le journal de ta clique raconte les exploits et les naufrages. À partager dans votre groupe.'),
    h('div.sect', h('h2', 'Le secret des pronos')),
    rule('🔒', 'Jusqu\'au coup d\'envoi', 'Tu peux modifier ton prono jusqu\'à la seconde du coup d\'envoi. Ensuite il est verrouillé et tous les pronos de la clique sont dévoilés en direct.'),
    h('div.sect', h('h2', 'Paris de saison')),
    h('div.card', h('table.t', h('tbody', [['Champion', P.champion], ['2e', P.second], ['3e', P.third], ['Sur le podium, mauvaise place', P.podium_misplaced], ['Chaque relégable trouvé', P.relegated], ['Meilleur buteur', P.scorer], ['Meilleur passeur', P.assist], ['Flop de la saison', P.flop], ['Surprise de la saison', P.surprise]].map(([l, p]) => h('tr', h('td', l), h('td.strong', `${p} pts`)))))),
    h('div.sect', h('h2', 'Classements')),
    rule('🌍', 'Compétition Cliquebet', 'Tous les joueurs y participent avec leurs points de pronos, de bonus, de club de cœur et de paris de saison. Malus, derbys et duels ne comptent que dans ta clique.'),
    rule('🏆', 'Départage', 'À égalité de points : le plus de scores exacts, puis le plus de bons écarts et bons résultats.'),
    h('p.tiny.muted.center.mt', 'Jeu gratuit, sans mise d\'argent. La cagnotte d\'une clique sert à offrir le lot du gagnant et passe par le service que vous choisissez.'));
}

// --- Notifications ---------------------------------------------------------------
export async function notifsPage() {
  const r = await api('/notifications');
  if (S.state.unread) { api('/notifications/read', { method: 'POST' }).catch(() => {}); S.state.unread = 0; }
  return h('div', top('Notifications', { back: true, right: h('a.icon-btn', { href: '#/moi', 'aria-label': 'Régler les notifications' }, icon('gear', 22)) }),
    r.items.length ? h('div.list', r.items.map((n) => h('a.li', { href: n.url && n.url.startsWith('/#') ? n.url.slice(1) : '#/pronos', style: { alignItems: 'flex-start' } }, h('span', { style: { width: '8px', height: '8px', borderRadius: '50%', background: n.read ? 'transparent' : 'var(--volt)', marginTop: '7px', flex: 'none' } }),
      h('div.grow', h('b', n.title), h('div.small.muted', { style: { whiteSpace: 'pre-line' } }, n.body), h('div.tiny.muted', { style: { marginTop: '4px' } }, `${shortDate(n.createdAt)} · ${hhmm(n.createdAt)}`)))))
      : empty('🔔', 'Rien pour l\'instant', 'Rappels avant les matchs, buts, points marqués et bilan de journée arrivent ici.'));
}

// --- Administration ----------------------------------------------------------------
let aTab = 'matches', aDay = null;
export async function adminPage({ refresh }) {
  if (!S.me.isAdmin) return h('div', top('Administration', { back: '#/moi' }), empty('🔒', 'Réservé à l\'administrateur'));
  const o = await api('/admin/overview');
  aDay = aDay || S.state.currentMatchday;
  const put = async (url, body, msg, method = 'PUT') => { try { const r = await api(url, { method, body }); toast(msg || 'Enregistré', 'ok'); await loadState(); refresh(); return r; } catch (e) { fail(e); } };
  let body;
  if (aTab === 'matches') {
    const ms = (await api(`/admin/matches/${aDay}`)).matches;
    const edit = (m) => sheet(`${S.teams.get(m.home_id).abbr} – ${S.teams.get(m.away_id).abbr}`, (close) => {
      const f = { status: h('select.input', ['scheduled', 'live', 'finished', 'postponed', 'cancelled'].map((s) => h('option', { value: s, selected: m.status === s }, { scheduled: 'À venir', live: 'En direct', finished: 'Terminé', postponed: 'Reporté', cancelled: 'Annulé' }[s]))),
        hs: h('input.input', { type: 'number', min: 0, max: 30, value: m.home_score ?? '', inputMode: 'numeric' }), as: h('input.input', { type: 'number', min: 0, max: 30, value: m.away_score ?? '', inputMode: 'numeric' }),
        oh: h('input.input', { value: m.odds_home ?? '', inputMode: 'decimal' }), od: h('input.input', { value: m.odds_draw ?? '', inputMode: 'decimal' }), oa: h('input.input', { value: m.odds_away ?? '', inputMode: 'decimal' }),
        tv: h('input.input', { value: m.broadcaster || '', maxLength: 40, placeholder: o.settings.defaultBroadcaster, list: 'tv-names' }), hl: h('input.input', { type: 'url', value: m.highlights_url || '', placeholder: 'https://www.youtube.com/watch?v=…' }) };
      return h('form', { onsubmit: async (e) => { e.preventDefault(); const b = { oddsHome: f.oh.value, oddsDraw: f.od.value, oddsAway: f.oa.value, broadcaster: f.tv.value, highlights: f.hl.value };
        if (f.status.value !== m.status) b.status = f.status.value; if (String(m.home_score ?? '') !== f.hs.value) b.homeScore = f.hs.value; if (String(m.away_score ?? '') !== f.as.value) b.awayScore = f.as.value;
        // La feuille ne se ferme que si le serveur accepte : en cas de refus (cote invalide…), la saisie reste à l'écran
        const sb = e.currentTarget.querySelector('[type=submit]'); sb.disabled = true;
        if (await put(`/admin/matches/${m.id}`, b, 'Match mis à jour, points recalculés')) close(); else sb.disabled = false; } },
        field('Statut', f.status), h('div.row.gap', field(`Buts ${S.teams.get(m.home_id).abbr}`, f.hs), field(`Buts ${S.teams.get(m.away_id).abbr}`, f.as)),
        h('div.row.gap', field('Cote 1', f.oh), field('Cote N', f.od), field('Cote 2', f.oa)), field('Diffuseur', f.tv, 'Ligue 1+, DAZN et Prime Video s\'affichent avec leur logo ; un autre nom reste en texte.'), h('datalist', { id: 'tv-names' }, ['Ligue 1+', 'DAZN', 'Prime Video'].map((n) => h('option', { value: n }))), field('Lien du résumé vidéo', f.hl, 'Laisse vide pour la recherche automatique.'),
        h('button.btn.block', { type: 'submit' }, 'Enregistrer'),
        m.manual ? h('button.btn.block.ghost.mt-s', { type: 'button', onclick: () => { close(); put(`/admin/matches/${m.id}`, { auto: true }, 'Synchronisation automatique rétablie'); } }, 'Rendre la main à la synchro automatique') : null,
        h('p.tiny.muted.mt', 'Un score ou un statut saisi à la main n\'est plus écrasé par la synchronisation automatique.'));
    });
    body = h('div', h('div.row.gap.mt', h('select.input', { 'aria-label': 'Journée', onchange: (e) => { aDay = Number(e.target.value); refresh(); } }, S.state.matchdays.map((d) => h('option', { value: d.n, selected: d.n === aDay }, `Journée ${d.n}`))),
      h('button.btn.sm.ghost', { onclick: () => put('/admin/sync', null, 'Synchronisation terminée', 'POST') }, 'Synchroniser')),
      h('p.tiny.muted.mt-s', o.lastSync ? `Dernière synchronisation : ${shortDate(o.lastSync)} à ${hhmm(o.lastSync)}` : 'Pas encore synchronisé'),
      h('div.list.mt', ms.map((m) => h('button.li', { onclick: () => edit(m) }, badge(m.home_id, 26), badge(m.away_id, 26), h('div.grow', h('div.small', `${S.teams.get(m.home_id).abbr} ${m.home_score ?? ''}${m.home_score != null ? '-' : '–'}${m.away_score ?? ''} ${S.teams.get(m.away_id).abbr}`), h('div.tiny.muted', `${shortDate(m.kickoff)} ${hhmm(m.kickoff)} · ${m.status}${m.manual ? ' · manuel' : ''}${m.odds_home ? '' : ' · sans cotes'}`)), icon('next', 16)))));
  } else if (aTab === 'settings') {
    const s = o.settings;
    const n = (key, label, hint, step = 1) => { const i = h('input.input', { type: 'number', step, value: s[key], inputMode: 'decimal' }); return [field(label, i, hint), () => [key, Number(i.value)], i, label]; };
    const fs = [n('upsetOdds', 'Seuil « contre la cote »', 'Cote minimale du résultat pour qu\'un score exact vaille 5 points.', 0.1), n('daringOdds', 'Prime d\'audace : cote', 'Bon résultat annoncé à cette cote ou plus : +1 point. 0 : désactivée.', 0.1), n('daringOdds2', 'Prime d\'audace doublée : cote', 'À cette cote ou plus : +2 points. 0 : pas de second palier.', 0.1), n('wildGoals', 'Score fou : buts', 'Score exact d\'un match à ce nombre de buts ou plus : +1 point. 0 : désactivé.'), n('bonusPerMatchday', 'Bonus ×2 par journée'), n('malusPerMatchday', 'Malus par journée'), n('malusPenalty', 'Points retirés par un malus'), n('halftimeChange', 'Coaching de mi-temps', '1 : un changement de prono à la pause par journée. 0 : désactivé.'), n('spiesPerSeason', 'Espionnages par saison'), n('fanBonus', 'Bonus club de cœur', 'Points en plus sur un score exact du club de cœur.'), n('derbyStake', 'Enjeu du derby'), n('maxLeagueSize', 'Joueurs max par clique'), n('maxLeaguesPerUser', 'Cliques max par joueur'), n('coachDailyLimit', 'Questions au coach par jour')];
    const tv = h('input.input', { value: s.defaultBroadcaster, maxLength: 40 });
    // Valeur du champ : les composantes locales de la date elle-même (son propre décalage horaire, été ou hiver, pas celui d'aujourd'hui)
    const localInput = (iso) => { const d = new Date(iso), p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
    const lock = h('input.input', { type: 'datetime-local', value: s.seasonLock ? localInput(s.seasonLock) : '' });
    const regs = new Set(s.top5Regulars);
    const lock0 = lock.value;
    body = h('form.mt', { onsubmit: (e) => { e.preventDefault();
      // Un champ numérique vidé ne doit pas partir à 0 : on refuse et on montre lequel
      const blank = fs.find((f) => f[2].value.trim() === '' || !Number.isFinite(Number(f[2].value)));
      if (blank) { blank[2].focus(); return toast(`« ${blank[3]} » : indique un nombre avant d'enregistrer.`, 'err'); }
      put('/admin/settings', { ...Object.fromEntries(fs.map((f) => f[1]())), defaultBroadcaster: tv.value, seasonLock: !lock.value ? null : lock.value === lock0 ? s.seasonLock : new Date(lock.value).toISOString(), top5Regulars: [...regs] }, 'Réglages enregistrés'); } },
      h('div.card', fs.map((f) => f[0]), field('Diffuseur par défaut', tv), field('Verrouillage des paris de saison', lock)),
      h('div.sect', h('h2', 'Habitués du top 5')), h('div.card', h('div.row.gap-s.wrap', teamsSorted().map((t) => h('button.chip' + (regs.has(t.id) ? '.volt' : ''), { type: 'button', 'aria-pressed': String(regs.has(t.id)), onclick: (e) => { regs.has(t.id) ? regs.delete(t.id) : regs.add(t.id); e.currentTarget.classList.toggle('volt'); } }, t.abbr)))),
      h('button.btn.block.mt', { type: 'submit' }, 'Enregistrer les réglages'),
      h('p.tiny.muted.mt-s', 'Changer le barème recalcule les points des matchs déjà joués au prochain passage du planificateur.'));
  } else if (aTab === 'users') {
    const list = h('div.list.mt');
    const search = async (q) => { if (q.length < 2) return list.replaceChildren(); const r = await api(`/admin/users?q=${encodeURIComponent(q)}`).catch(() => ({ users: [] }));
      list.replaceChildren(...r.users.map((u) => h('div.li', avatar(u.emoji, 32), h('div.grow', h('b', u.username), h('div.tiny.muted', `inscrit le ${shortDate(u.createdAt)}${u.isAdmin ? ' · admin' : ''}`)),
        h('button.chip', { onclick: async () => { const r2 = await put(`/admin/users/${u.id}/reset-password`, null, 'Mot de passe réinitialisé', 'POST'); if (r2 && r2.password) sheet('Mot de passe provisoire', () => [h('p.small.muted', `À transmettre à ${u.username}, qui le changera dans ses réglages :`), h('div.code', { style: { userSelect: 'all' } }, r2.password)]); } }, 'Nouveau mot de passe'),
        u.id !== S.me.id ? h('button.icon-btn', { 'aria-label': `Supprimer ${u.username}`, style: { color: 'var(--coral)' }, onclick: () => confirmSheet(`Supprimer ${u.username} ?`, 'Compte, pronos et points sont effacés définitivement.', 'Supprimer', () => put(`/admin/users/${u.id}`, null, 'Compte supprimé', 'DELETE'), true) }, icon('x', 16)) : null))); };
    let t; body = h('div', h('input.input.mt', { placeholder: 'Chercher un pseudo (2 lettres minimum)', 'aria-label': 'Chercher un joueur', oninput: (e) => { clearTimeout(t); t = setTimeout(() => search(e.target.value.trim()), 250); } }), list,
      h('p.tiny.muted.mt', 'Mot de passe oublié : génère un mot de passe provisoire et transmets-le au joueur.'));
  } else {
    const p = o.provisional || {}, closed = !!o.seasonResults;
    const sc = h('input.input', { value: ((o.seasonResults || p).scorers || []).join(', '), placeholder: 'Nom du meilleur buteur (plusieurs si ex æquo)' }), as = h('input.input', { value: ((o.seasonResults || p).assists || []).join(', '), placeholder: 'Nom du meilleur passeur' });
    body = h('div.mt', h('div.card', h('b', closed ? 'Saison clôturée' : 'Clôturer la saison'), h('p.small.muted.mt-s', closed ? 'Les points des paris de saison sont attribués.' : 'Fige le classement final de Ligue 1 et attribue les points des paris de saison à tous les joueurs.'),
      h('p.small.mt-s', `Classement ${closed ? 'retenu' : 'actuel'} : ${((o.seasonResults || p).standings || []).slice(0, 5).map((id) => S.teams.get(id).abbr).join(', ')}…`),
      closed ? null : [field('Meilleur(s) buteur(s)', sc), field('Meilleur(s) passeur(s)', as)],
      closed ? h('button.btn.block.line.mt', { onclick: () => confirmSheet('Rouvrir la saison ?', 'Les points des paris de saison sont retirés jusqu\'à la prochaine clôture.', 'Rouvrir', () => put('/admin/season/close', null, 'Saison rouverte', 'DELETE'), true) }, 'Annuler la clôture')
        : h('button.btn.block.mt', { onclick: () => confirmSheet('Clôturer la saison ?', 'Les points des paris de saison sont attribués à tous les joueurs.', 'Clôturer', () => put('/admin/season/close', { standings: p.standings, scorers: sc.value.split(',').map((x) => x.trim()).filter(Boolean), assists: as.value.split(',').map((x) => x.trim()).filter(Boolean) }, 'Saison clôturée', 'POST')) }, 'Clôturer et attribuer les points')),
      h('button.btn.block.ghost.mt', { onclick: () => confirmSheet('Tout recalculer ?', 'Recalcule tous les points à partir des pronos et des résultats. Peut prendre plusieurs minutes avec beaucoup de joueurs.', 'Recalculer', () => put('/admin/rebuild', null, 'Points recalculés', 'POST')) }, 'Recalculer tous les points'));
  }
  return h('div', top('Administration', { back: '#/moi' }),
    h('div.tiles.four', tile(num(o.counts.users), 'joueurs'), tile(num(o.counts.leagues), 'cliques'), tile(num(o.counts.predictions), 'pronos'), tile(num(o.counts.pushDevices), 'appareils notifiés')),
    h('p.tiny.muted.mt-s', `Scout IA : ${o.coachEnabled ? 'activé' : 'désactivé (pas de clé d\'API sur le serveur)'} · file de notifications : ${o.counts.pushQueue}`),
    h('div.mt', seg([['matches', 'Matchs'], ['settings', 'Barème'], ['users', 'Joueurs'], ['season', 'Saison']], aTab, (v) => { aTab = v; refresh(); })), body);
}
