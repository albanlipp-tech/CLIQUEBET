import { crestSvg } from './brand.js';
// Outils communs : appels API, construction du DOM, formats, composants de base.
export const S = { me: null, state: null, league: null }; // état partagé de l'app

// --- API -------------------------------------------------------------------
export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
// keepalive : la requête part même si la page est fermée ou rechargée juste après (enregistrements en attente)
export async function api(path, { method = 'GET', body, keepalive = false } = {}) {
  let res;
  try {
    res = await fetch('/api' + path, {
      method, credentials: 'same-origin', keepalive,
      headers: { 'content-type': 'application/json', 'x-requested-with': 'cliquebet' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new ApiError(0, 'Pas de connexion. Vérifie ton réseau et réessaie.'); }
  let data = null;
  try { data = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok) {
    if (res.status === 401 && S.me) { S.me = null; location.reload(); }
    throw new ApiError(res.status, (data && data.error) || 'Une erreur est survenue. Réessaie.');
  }
  learn(data);
  return data;
}
// Les pseudos croisés dans les réponses du serveur : ils donnent les initiales des avatars
const names = new Map();
function learn(x) {
  if (Array.isArray(x)) { for (const y of x) if (y && typeof y === 'object') learn(y); return; }
  if (!x || typeof x !== 'object') return;
  const id = typeof x.userId === 'number' ? x.userId : x.id, name = x.username || x.name;
  if (typeof id === 'number' && typeof name === 'string' && 'emoji' in x) names.set(id, name);
  for (const y of Object.values(x)) if (y && typeof y === 'object') learn(y);
}

// --- DOM -------------------------------------------------------------------
// h('div.card.big', { onclick, style, title }, enfants…) — texte toujours échappé
export function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props != null && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k === 'style' && typeof v === 'object') for (const [p, val] of Object.entries(v)) { if (p.startsWith('--')) el.style.setProperty(p, val); else el.style[p] = val; }
    else if (k === 'html') el.innerHTML = v; // réservé aux SVG internes
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : String(c)); };
  kids.forEach(add);
  return el;
}
export const $ = (sel, root = document) => root.querySelector(sel);

const ICONS = {
  pronos: '<path d="M4 6h16M4 12h9M4 18h7M15 17l2 2 4-5"/>',
  rank: '<path d="M5 20v-7M12 20V5M19 20v-10"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 5 5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 6H4v1a3 3 0 0 0 4 3M16 6h4v1a3 3 0 0 1-4 3M12 13v4M8 20h8M10 17h4"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
  board: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9.5" r="1.8"/><path d="m14.5 13 3 3m0-3-3 3M10 11.5c1.5 1.8 2.6 2.4 4 2.8"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2Z"/><path d="M10 21h4"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  play: '<path d="M8 5v14l11-7L8 5Z"/>',
  tv: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/>',
  pin: '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a7 7 0 0 1 4 6"/>',
  send: '<path d="M4 12 20 4l-5 16-3-7-8-1Z"/>',
  swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  ball: '<circle cx="12" cy="12" r="9"/><path d="m12 8 4 3-1.5 4.5h-5L8 11z"/>',
  bolt: '<path d="M13 2 5 14h6l-1 8 8-12h-6l1-8Z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
};
export const icon = (name, size = 20) => h('span.ico', { 'aria-hidden': 'true', html: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>` });
export const logo = (size = 28) => h('span.logo', { 'aria-hidden': 'true', html: crestSvg(size) });

// Petits signes du jeu : but, cartons, changement
export const glyph = (k, size = 14) => (k === 'yellow' || k === 'red' ? h('i.gl.' + k, { role: 'img', 'aria-label': k === 'red' ? 'Carton rouge' : 'Carton jaune' }) : icon({ goal: 'ball', pen: 'ball', og: 'ball', penmiss: 'x', sub: 'swap', var: 'tv' }[k] || 'next', size));

// --- Formats ---------------------------------------------------------------
const fmt = (opt) => new Intl.DateTimeFormat('fr-FR', opt);
const F = {
  time: fmt({ hour: '2-digit', minute: '2-digit' }),
  day: fmt({ weekday: 'long', day: 'numeric', month: 'long' }),
  short: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
  dm: fmt({ day: 'numeric', month: 'short' }),
};
export const hhmm = (iso) => F.time.format(new Date(iso));
export const dayLabel = (iso) => { const s = F.day.format(new Date(iso)); return s[0].toUpperCase() + s.slice(1); };
export const shortDate = (iso) => F.short.format(new Date(iso)).replace(/\./g, '');
// « il y a 3 h », « hier », puis la date
export const ago = (iso) => { const d = (nowMs() - Date.parse(iso)) / 60000; return d < 1 ? 'à l\'instant' : d < 60 ? `${Math.floor(d)} min` : d < 1440 ? `${Math.floor(d / 60)} h` : d < 2880 ? 'hier' : d < 10080 ? `${Math.floor(d / 1440)} j` : shortDate(iso); };
export const dm = (iso) => F.dm.format(new Date(iso)).replace(/\./g, '');
export const plural = (n, one, many) => `${n} ${Math.abs(n) > 1 ? many || one + 's' : one}`;
export const pts = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;
export const nth = (n) => (n === 1 ? '1er' : `${n}e`);
export const num = (n) => Number(n).toLocaleString('fr-FR');
export const odd = (x) => (x == null ? '–' : x.toFixed(2).replace('.', ','));
export const pct = (x) => `${Math.round(x * 100)} %`;
let skew = 0; // décalage entre l'horloge du téléphone et celle du serveur
export const setServerTime = (iso) => { if (iso) skew = Date.parse(iso) - Date.now(); };
export const nowMs = () => Date.now() + skew;
export function countdown(iso) {
  const d = Date.parse(iso) - nowMs();
  if (d <= 0) return null;
  const m = Math.floor(d / 60000), hh = Math.floor(m / 60), dd = Math.floor(hh / 24);
  if (dd >= 2) return `${dd} j`;
  if (hh >= 1) return `${hh} h ${String(m % 60).padStart(2, '0')}`;
  if (m >= 1) return `${m} min`;
  return 'moins d\'1 min';
}
// Retire les emojis d'un texte écrit par le serveur (fil, notifications) : l'app n'en affiche pas
export const plain = (t) => String(t == null ? '' : t).replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]+/gu, '').replace(/[ \t]{2,}/g, ' ').replace(/ +([,.])/g, '$1').trim();
export const KIND = {
  upset: { label: 'Contre la cote', cls: 'k-upset' }, exact: { label: 'Score exact', cls: 'k-exact' },
  diff: { label: 'Bon écart', cls: 'k-diff' }, result: { label: 'Bon résultat', cls: 'k-result' }, miss: { label: 'Raté', cls: 'k-miss' },
};
export const RES = { W: ['V', 'r-w', 'Victoire'], D: ['N', 'r-d', 'Nul'], L: ['D', 'r-l', 'Défaite'] };

// --- Équipes ---------------------------------------------------------------
export const team = (id) => S.teams.get(id) || { id, name: '?', abbr: '?', color: '#444' };
// Mode supporter : la culture du club de cœur (surnoms, cri, couleurs) et le nom des grandes affiches
export const fanPack = (teamId = S.me && S.me.favTeam) => (teamId && S.state && S.state.fanPacks ? S.state.fanPacks[teamId] || null : null);
// Le parler du club : la formule locale quand le mode supporter est actif, sinon la phrase standard
export const say = (key, fallback) => { const p = fanOn() ? fanPack() : null; return (p && p.p && p.p[key]) || fallback; };
export const fanOn = () => { try { return localStorage.getItem('cb_fan') === 'on'; } catch { return false; } };
export const derbyName = (m) => (S.state.derbyNames || {})[`${m.homeId}-${m.awayId}`] || null;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
// Luminance relative et contraste, selon la formule des règles d'accessibilité (WCAG)
const relLum = (hex) => { const [r, g, b] = rgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// Couleur d'accent tirée du club : éclaircie jusqu'à rester bien lisible sur le fond nuit (un bleu marine ou un grenat tels quels seraient illisibles)
// En apparence claire, c'est l'inverse : la couleur du club fonce jusqu'à se lire sur le fond craie
const lightTheme = () => document.documentElement.dataset.theme === 'light';
const accentOnLight = (hex) => { let c = rgb(hex); for (let i = 0; i < 14 && contrast(hexOf(c), '#E9E8E2') < 4.5; i++) c = c.map((v) => v * 0.88); return hexOf(c); };
// L'accent des images à partager, toujours dessinées sur fond nuit
export const nightAccent = () => { const p = fanOn() ? fanPack() : null; return p ? accentOf(p.c1) : '#FF4A12'; };
const accentOf = (hex) => { let c = rgb(hex); for (let i = 0; i < 12 && contrast(hexOf(c), '#1F2226') < 5; i++) c = c.map((v) => v + (255 - v) * 0.14); return hexOf(c); };
// Texte posé sur l'accent : nuit ou blanc, celui qui se lit le mieux
const inkOn = (hex) => (contrast(hex, '#0B0C0E') >= contrast(hex, '#FFFFFF') ? '#0B0C0E' : '#FFFFFF');
// Les deux équipes d'un match, chacune dans sa couleur : assez vives pour le fond, et jamais confondues l'une avec l'autre
const apart = (a, b) => { const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b), rm = (r1 + r2) / 2; return Math.sqrt((2 + rm / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - rm) / 256) * (b1 - b2) ** 2); };
export function matchColors(homeId, awayId) {
  const light = lightTheme(), bg = light ? '#FFFFFF' : '#15171A';
  const fit = (hex) => { let c = rgb(hex); for (let i = 0; i < 14 && contrast(hexOf(c), bg) < (light ? 2.2 : 3.2); i++) c = c.map((v) => (light ? v * 0.9 : v + (255 - v) * 0.12)); return hexOf(c); };
  const of = (id) => { const p = fanPack(id), t = team(id); return [(p && p.c1) || t.color, p && p.c2].filter((x) => /^#[0-9a-f]{6}$/i.test(x || '')).map(fit); };
  const H = of(homeId), A = of(awayId), pairs = [[0, 0], [0, 1], [1, 0], [1, 1]].map(([i, j]) => [H[i], A[j]]).filter(([x, y]) => x && y);
  const [h1, a1] = pairs.find(([x, y]) => apart(x, y) >= 200) || [H[0] || '#FF4A12', light ? '#15171A' : '#F1F0EC'];
  return { h: h1, a: a1, hInk: inkOn(h1), aInk: inkOn(a1) };
}
const isRed = (hex) => { const [r, g, b] = rgb(hex); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx - mn < 40) return false; const h = mx === r ? ((g - b) / (mx - mn)) * 60 : mx === g ? 120 + ((b - r) / (mx - mn)) * 60 : 240 + ((r - g) / (mx - mn)) * 60; return ((h + 360) % 360) >= 335 || ((h + 360) % 360) <= 25; };
// Un club bleu : la couleur « équipe à l'extérieur » des graphiques (cyan) se confondrait avec l'accent, on la passe à l'ambre
const isBlue = (hex) => { const [r, g, b] = rgb(hex); return b > r + 30 && b >= g - 10; };
const mixNight = (hex) => hexOf(rgb(hex).map((v, i) => v * 0.04 + [11, 12, 14][i] * 0.96));
// Météo au coup d'envoi : l'icône et la température ; `full` ajoute pluie et vent
export function weatherChip(w, { full = false } = {}) {
  if (!w || w.temp == null) return null;
  const t = `${Math.round(w.temp)}°`;
  const more = [w.rainProb != null && w.rainProb >= 20 ? `pluie ${w.rainProb} %` : w.rain ? `pluie ${String(w.rain).replace('.', ',')} mm/h` : null, w.wind != null && w.wind >= 15 ? `vent ${Math.round(w.wind)} km/h` : null].filter(Boolean);
  const title = `Météo prévue au coup d'envoi : ${w.label.toLowerCase()}, ${t}${more.length ? `, ${more.join(', ')}` : ''}`;
  return h('span.wx' + (w.alert ? '.alert' : ''), { title, 'aria-label': title }, full ? [w.label, ' · ', t, more.length ? ` · ${more.join(' · ')}` : null].filter(Boolean) : t);
}

// Diffuseur : le logo officiel de la chaîne quand elle est connue, sinon son nom. `compact` : version courte pour les cartes.
export function tvLogo(tv, { compact = false, size = 16 } = {}) {
  if (!tv) return null;
  const text = () => h('span.tvname', compact ? null : icon('tv', 14), tv.name);
  const src = compact ? tv.mark : tv.logo;
  if (!src) return text();
  const img = h('img.tvlogo', { src, alt: tv.name, title: `Diffusé sur ${tv.name}`, height: size, loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => img.replaceWith(text()), { once: true });
  return img;
}

export function applyFan() {
  const p = fanOn() ? fanPack() : null, r = document.documentElement;
  r.classList.toggle('fan', !!p);
  r.classList.toggle('fan-red', !!p && isRed(p.c1));
  r.classList.toggle('fan-cyan', !!p && isBlue(p.c1));
  if (p) { const acc = lightTheme() ? accentOnLight(p.c1) : accentOf(p.c1); r.style.setProperty('--club1', p.c1); r.style.setProperty('--club2', p.c2); r.style.setProperty('--club-accent', acc); r.style.setProperty('--club-ink', inkOn(acc)); }
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = lightTheme() ? '#F4F3EF' : p ? mixNight(p.c1) : '#0B0C0E';
}
window.addEventListener('cb-theme', applyFan); // le réglage change, ou le téléphone passe du jour à la nuit

// Pastille de secours, aux deux couleurs du club : affichée seulement si le logo manque ou ne charge pas
const DISC = { OM: ['#FFFFFF', '#2FAEE0'], PSG: ['#0B2A7A', '#D8172B'], OL: ['#FFFFFF', '#1D3FC4'], RCL: ['#FFC72C', '#D8172B'], LOSC: ['#C2051B', '#1B2A5C'], ASM: ['#E2231A', '#FFFFFF'], OGCN: ['#D8172B', '#1A1A1A'], SRFC: ['#E2231A', '#1A1A1A'], SB29: ['#E2231A', '#F1F0EC'], FCL: ['#F46100', '#1A1A1A'], RCSA: ['#1F6FD6', '#FFFFFF'], TFC: ['#5B2A86', '#FFFFFF'], AJA: ['#FFFFFF', '#1F5FC4'], SCO: ['#1A1A1A', '#FFFFFF'], HAC: ['#8CC4E6', '#14265E'], PFC: ['#14265E', '#8CC4E6'], ESTAC: ['#1D3FC4', '#FFFFFF'], LMFC: ['#D62B11', '#FFC72C'] };
function disc(t, size) {
  const id = t.id, p = (S.state && S.state.fanPacks && S.state.fanPacks[id]) || {};
  const [a, b] = DISC[t.abbr] || [p.c1 || t.color || '#4A4E55', p.c2 || '#F1F0EC'];
  const s_ = Math.round(size * (size > 30 ? 0.86 : 0.8));
  return h('span.badge', { title: t.name, style: { width: s_ + 'px', height: s_ + 'px', margin: `${(size - s_) / 2}px`, background: `linear-gradient(90deg, ${a} 50%, ${b} 50%)` } });
}
// Le logo officiel du club, servi par notre serveur (server/logos.js)
export function badge(id, size = 36) {
  const t = team(id);
  if (!t.logo) return disc(t, size);
  const el = h('span.badge.crest', { title: t.name, style: { width: size + 'px', height: size + 'px' } });
  el.append(h('img', { src: t.logo, alt: '', width: size, height: size, decoding: 'async', onerror: () => el.replaceWith(disc(t, size)) }));
  return el;
}
export const formDots = (letters) => h('span.form', { 'aria-label': 'Forme : ' + letters.map((r) => RES[r][2]).join(', ') }, letters.map((r) => h('i.' + RES[r][1], RES[r][0])));
// Avatar : la photo du joueur si on a le droit de la voir (membres de ses cliques), sinon ses initiales
const TINTS = ['#3A3E45', '#5B3B6B', '#23566B', '#6B4A1F', '#2F5A3C', '#6B2B33', '#2C4A7A', '#5A5324'];
const initials = (n) => { const w = String(n || '').trim().split(/[\s_.-]+/).filter(Boolean); return (w.length > 1 ? [...w[0]][0] + [...w[1]][0] : [...(w[0] || '?')].slice(0, 2).join('')).toUpperCase(); };
export const avatar = (_emoji, size = 32, userId = null) => {
  const box = { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.37) + 'px' };
  if (userId == null) return h('span.avatar.bot', { style: box, 'aria-hidden': 'true' }, icon('spark', Math.round(size * 0.56))); // Le Coach
  const name = S.me && S.me.id === userId ? S.me.username : names.get(userId);
  const ini = () => initials(name);
  const src = S.state && S.state.photos ? S.state.photos[userId] : null;
  const el = h('span.avatar' + (src ? '.photo' : ''), { style: { ...box, background: TINTS[userId % TINTS.length] }, 'aria-hidden': 'true' });
  if (!src) { el.textContent = ini(); return el; }
  const img = h('img', { src, alt: '', width: size, height: size, loading: 'lazy', decoding: 'async' });
  img.onerror = () => { el.classList.remove('photo'); el.textContent = ini(); };
  el.append(img);
  return el;
};

// --- Composants ------------------------------------------------------------
let toastTimer;
export function toast(msg, kind = '') {
  const el = $('#toast');
  el.textContent = msg; el.className = 'show ' + kind;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ''; }, kind === 'err' ? 4200 : 2400);
}
export const fail = (e) => toast(e.message || 'Erreur', 'err');

// Panneau qui monte du bas (choix, formulaires courts)
export function sheet(title, build) {
  const close = () => { wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 180); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const body = h('div.sheet-body');
  const wrap = h('div.sheet-wrap', { onclick: (e) => { if (e.target === wrap) close(); } },
    h('div.sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div.sheet-head', h('h2', title), h('button.icon-btn', { onclick: close, 'aria-label': 'Fermer' }, icon('x'))), body));
  body.append(...[].concat(build(close)).filter(Boolean));
  document.body.append(wrap);
  document.addEventListener('keydown', esc);
  requestAnimationFrame(() => wrap.classList.add('open'));
  const first = wrap.querySelector('input, select, textarea');
  if (first) setTimeout(() => first.focus(), 200);
  return close;
}
export function confirmSheet(title, text, label, action, danger = false) {
  sheet(title, (close) => [h('p.muted', text), h('div.row.gap', h('button.btn.ghost.grow', { onclick: close }, 'Annuler'),
    h('button.btn.grow' + (danger ? '.danger' : ''), { onclick: async (e) => { e.target.disabled = true; try { await action(); close(); } catch (err) { fail(err); e.target.disabled = false; } } }, label))]);
}
export const field = (label, input, hint) => h('label.field', h('span', label), input, hint ? h('small', hint) : null);
export const empty = (_emoji, title, text, action) => h('div.empty', h('h2', title), text ? h('p', text) : null, action || null);
export const skeleton = (n = 4) => h('div.skel', Array.from({ length: n }, () => h('div.skel-row')));
export const seg = (items, value, onpick) => h('div.seg', { role: 'tablist' }, items.map(([v, label]) => h('button' + (v === value ? '.on' : ''), { role: 'tab', 'aria-selected': String(v === value), onclick: () => onpick(v) }, label)));
export const tile = (value, label, cls = '') => h('div.tile' + (cls ? '.' + cls : ''), h('b', value), h('span', label));
export const bar2 = (label, a, b, fmtv = (x) => x, better = 'high') => { // comparaison domicile / extérieur
  const tot = (Math.abs(a) + Math.abs(b)) || 1;
  const wa = a === b ? '' : (a > b) === (better === 'high') ? '.win' : '';
  const wb = a === b ? '' : (b > a) === (better === 'high') ? '.win' : '';
  return h('div.cmp', h('b' + wa, fmtv(a)), h('div.cmp-mid', h('span', label), h('div.cmp-bar', h('i.a' + wa, { style: { width: (Math.abs(a) / tot) * 100 + '%' } }), h('i.b' + wb, { style: { width: (Math.abs(b) / tot) * 100 + '%' } }))), h('b' + wb, fmtv(b)));
};

export async function shareOrCopy({ title, text, url }) {
  if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(`${text} ${url}`.trim()); toast('Lien copié : colle-le dans ton groupe !', 'ok'); }
  catch { sheet('Lien à partager', () => [h('p.muted', 'Copie ce lien et envoie-le à tes potes :'), h('input.input', { value: url, readOnly: true, onfocus: (e) => e.target.select() })]); }
}
export const go = (hash) => { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; };
export const leagueQ = (pfx = '?') => (S.league ? `${pfx}league=${S.league}` : '');
export const currentLeague = () => (S.state.leagues || []).find((l) => l.id === S.league) || null;

// Membres de la clique courante (pseudo, avatar), gardés une minute
const mcache = new Map();
export async function leagueMembers(id = S.league) {
  if (!id) return new Map();
  const c = mcache.get(id);
  if (c && Date.now() - c.t < 60000) return c.map;
  const lg = await api(`/leagues/${id}`).catch(() => null);
  const map = new Map((lg ? lg.members : []).map((u) => [u.id, { name: u.username, emoji: u.emoji }]));
  mcache.set(id, { t: Date.now(), map });
  return map;
}
export const forgetMembers = () => mcache.clear();
