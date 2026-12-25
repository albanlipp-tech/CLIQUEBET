// Scout IA : discussion avec un analyste Ligue 1 nourri des données de l'app (rangée dans l'onglet Scout).
import { S, api, h, icon, fail, empty } from './lib.js';
import { top } from './app.js';

const history = []; // la conversation vit le temps de la session
let ctx = {};
// Markdown léger du coach : gras, titres, listes. Construit en nœuds DOM, sans HTML brut.
function inline(t) { return t.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((x) => (x.startsWith('**') && x.endsWith('**') && x.length > 4 ? h('b', x.slice(2, -2)) : x.replace(/\*/g, ''))); }
function md(text) {
  const out = []; let list = null;
  for (const raw of String(text).split('\n')) {
    const l = raw.trim();
    if (!l) { list = null; continue; }
    const li = l.match(/^(?:[-•*]|\d+[.)])\s+(.*)$/);
    if (li) { if (!list) { list = h('ul'); out.push(list); } list.append(h('li', inline(li[1]))); continue; }
    list = null;
    const hd = l.match(/^#{1,4}\s+(.*)$/);
    out.push(hd ? h('h4', inline(hd[1])) : h('p', inline(l)));
  }
  return out;
}
const SUGG = ['Quels sont les 3 pronos les plus sûrs de la journée ?', 'Sur quel match poser mon bonus ×2 ?', 'Quel match sent le coup contre la cote ?', 'Où placer mon malus pour faire mal aux autres ?'];

export async function coachPage({ refresh }) {
  const st = await api('/coach/status');
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem('cb_coach') || 'null'); sessionStorage.removeItem('cb_coach'); } catch { /* ignore */ }
  if (pending) ctx = { matchId: pending.matchId, matchday: pending.matchday };
  if (!st.enabled) return h('div', top('Scout IA', { back: '#/scout' }), empty('🧠', 'Le scout IA n\'est pas encore activé', 'Il a besoin d\'une clé d\'API Claude configurée sur le serveur (voir le guide d\'installation). En attendant, toute l\'analyse chiffrée est dans la fiche de chaque match.', h('a.btn', { href: '#/pronos' }, 'Voir les matchs')));
  const chat = h('div.chat', { 'aria-live': 'polite' });
  const left = h('span.tiny.muted');
  const paintLeft = (used) => { left.textContent = `${Math.max(0, st.limit - used)} question${st.limit - used > 1 ? 's' : ''} restante${st.limit - used > 1 ? 's' : ''} aujourd'hui`; };
  let used = st.used; paintLeft(used);
  const bubble = (role, text) => { const el = h('div.msg.' + (role === 'user' ? 'user' : 'bot'), text); chat.append(el); return el; };
  const intro = h('div', h('div.card', h('h3', 'Ton analyste Ligue 1'), h('p.small.muted.mt-s', 'Je connais le classement, la forme, les stats domicile/extérieur, l\'xG estimé, les cotes et le barème du jeu. Je peux aussi chercher les dernières infos (blessés, suspendus, compos probables).')),
    h('div.sugg.mt', SUGG.map((q) => h('button', { onclick: () => send(q) }, q))));
  history.forEach((m) => { const el = bubble(m.role, m.role === 'user' ? m.content : ''); if (m.role !== 'user') el.append(...md(m.content)); });
  const input = h('textarea', { rows: 1, placeholder: 'Pose ta question au scout…', maxLength: 600, 'aria-label': 'Ta question', onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } } });
  const btn = h('button.btn', { type: 'submit', 'aria-label': 'Envoyer', style: { padding: '0 14px' } }, icon('send', 20));
  const form = h('form', { onsubmit: (e) => { e.preventDefault(); const q = input.value.trim(); if (q) send(q); } }, input, btn);
  let busy = false;
  async function send(q) {
    if (busy) return;
    busy = true; btn.disabled = true; input.value = ''; intro.hidden = true;
    history.push({ role: 'user', content: q }); bubble('user', q);
    const out = bubble('bot', ''); const body = h('div'); const status = h('span.status', 'Le scout réfléchit…'); out.append(body, status);
    let text = '';
    const scroll = () => window.scrollTo({ top: document.body.scrollHeight });
    scroll();
    try {
      const res = await fetch('/api/coach', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'cliquebet' }, body: JSON.stringify({ messages: history.slice(-12), ...ctx }) });
      if (!res.ok || !res.body) throw new Error('Le scout IA est indisponible pour le moment.');
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n\n'); buf = parts.pop();
        for (const p of parts) {
          if (!p.startsWith('data: ')) continue;
          const ev = JSON.parse(p.slice(6));
          if (ev.type === 'text') { text += ev.text; status.remove(); body.replaceChildren(...md(text)); scroll(); }
          else if (ev.type === 'status') { status.textContent = ev.text; if (!status.isConnected) out.append(status); }
          else if (ev.type === 'sources' && ev.items.length) out.append(h('span.src', 'Sources : ', ev.items.slice(0, 5).map((s) => h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.title || new URL(s.url).hostname))));
          else if (ev.type === 'error') throw new Error(ev.message);
        }
      }
      status.remove();
      if (text) { history.push({ role: 'assistant', content: text }); used++; paintLeft(used); } else throw new Error('Pas de réponse. Réessaie.');
    } catch (e) { status.remove(); if (!text) { out.remove(); history.pop(); } fail(e); }
    busy = false; btn.disabled = false;
  }
  if (pending && pending.q) setTimeout(() => send(pending.q), 50);
  return h('div',
    top('Scout IA', { back: '#/scout', right: history.length ? h('button.chip', { onclick: () => { history.length = 0; ctx = {}; refresh(); } }, 'Nouvelle discussion') : null }),
    intro, chat,
    h('div.composer', form, h('div.row.between', { style: { maxWidth: '532px', margin: '4px auto 0' } }, left, h('span.tiny.muted', 'Une IA peut se tromper : c\'est toi qui pronostiques.'))));
}
