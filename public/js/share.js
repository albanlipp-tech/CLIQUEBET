// Carte à partager (format story 1080×1920) : le bilan de la journée de la clique.
import { S, toast, pts, nth } from './lib.js';

export async function shareCard(r, league) {
  await Promise.all([document.fonts.load('800 80px "Bricolage Grotesque"'), document.fonts.load('600 40px Geist')]).catch(() => {});
  const W = 1080, H = 1920, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const disp = (s, w = 800) => `${w} condensed ${s}px "Bricolage Grotesque", "Arial Narrow", sans-serif`, body = (s, w = 600) => `${w} ${s}px Geist, system-ui, sans-serif`;
  x.fillStyle = '#0B0F14'; x.fillRect(0, 0, W, H);
  const g = x.createRadialGradient(W, 0, 0, W, 0, 1100); g.addColorStop(0, 'rgba(215,255,62,.22)'); g.addColorStop(1, 'rgba(215,255,62,0)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // Logo
  x.lineCap = 'round'; x.strokeStyle = '#D7FF3E'; x.lineWidth = 20; x.beginPath(); x.arc(140, 170, 46, 0.7, Math.PI * 2 - 0.7); x.stroke();
  x.fillStyle = '#F3F6F8'; x.beginPath(); x.arc(142, 170, 13, 0, 7); x.fill();
  x.font = '800 78px "Bricolage Grotesque", sans-serif'; x.letterSpacing = '-3px'; x.textBaseline = 'middle'; x.fillText('clique', 220, 174);
  x.fillStyle = '#D7FF3E'; x.fillText('bet', 220 + x.measureText('clique').width, 174); x.letterSpacing = '0px';
  x.textBaseline = 'alphabetic';
  x.fillStyle = '#93A1B0'; x.font = body(40); x.fillText(`${league ? league.name : 'Ma clique'} · Journée ${r.matchday}`, 90, 330);
  x.fillStyle = '#F3F6F8'; x.font = '800 132px "Bricolage Grotesque", sans-serif'; x.letterSpacing = '-5px'; x.fillText('Le bilan', 90, 480); x.letterSpacing = '0px';
  // Classement de la journée
  const all = r.league.day, mine = all.find((u) => u.userId === S.me.id);
  const rows = all.length <= 6 || !mine || all.indexOf(mine) < 6 ? all.slice(0, 6) : [...all.slice(0, 5), mine];
  let y = 590;
  rows.forEach((u) => {
    const me = u.userId === S.me.id;
    x.fillStyle = me ? 'rgba(215,255,62,.16)' : '#131A22';
    x.beginPath(); x.roundRect(70, y, W - 140, 112, 28); x.fill();
    if (me) { x.fillStyle = '#D7FF3E'; x.beginPath(); x.roundRect(70, y, 12, 112, 6); x.fill(); }
    x.fillStyle = u.rank === 1 ? '#FFC53D' : '#93A1B0'; x.font = disp(64); x.textAlign = 'center'; x.fillText(u.rank, 150, y + 78);
    x.font = '56px serif'; x.fillText(u.emoji || '⚽', 250, y + 76);
    x.textAlign = 'left'; x.fillStyle = '#F3F6F8'; x.font = body(46, 700); x.fillText(u.name.slice(0, 16), 310, y + 73);
    x.textAlign = 'right'; x.font = disp(76); x.fillStyle = me ? '#D7FF3E' : '#F3F6F8'; x.fillText(pts(u.total), W - 110, y + 82);
    x.textAlign = 'left';
    y += 128;
  });
  const me = r.league.general.find((u) => u.userId === S.me.id), first = r.league.general[0];
  y += 30;
  x.fillStyle = '#93A1B0'; x.font = body(40); x.fillText('Au général', 90, y);
  x.fillStyle = '#F3F6F8'; x.font = disp(84);
  x.fillText(first ? `${first.userId === S.me.id ? 'Je suis' : first.name + ' est'} en tête (${first.total} pts)` : '', 90, y + 96, W - 180);
  if (me && first && me.userId !== first.userId) { x.fillStyle = '#D7FF3E'; x.font = disp(64, 700); x.fillText(`Moi : ${nth(me.rank)} sur ${r.league.general.length}, ${me.total} pts`, 90, y + 180, W - 180); }
  if (r.coach) { x.fillStyle = '#93A1B0'; x.font = body(36); x.fillText(`🤖 Le Coach (l'algorithme) : ${r.coach.total} pts sur la journée`, 90, y + 262, W - 180); }
  x.fillStyle = '#F3F6F8'; x.font = disp(60, 700); x.fillText('Le foot se joue aussi entre potes.', 90, H - 190);
  x.fillStyle = '#93A1B0'; x.font = body(36); x.fillText(league ? `${location.host} · code ${league.code}` : location.host, 90, H - 120);
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  const file = new File([blob], `cliquebet-j${r.matchday}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: `Bilan J${r.matchday}` }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Image enregistrée : partage-la dans ta story ou ton groupe.', 'ok');
}

// --- Cartes perso : mes stats de la journée, ma médaille ---------------------------------
const cssVar = (name, fallback) => (getComputedStyle(document.documentElement).getPropertyValue(name) || '').trim() || fallback;
const FONT = { disp: (s, w = 800) => `${w} condensed ${s}px "Bricolage Grotesque", "Arial Narrow", sans-serif`, body: (s, w = 600) => `${w} ${s}px Geist, system-ui, sans-serif` };
async function story(accent) {
  await Promise.all([document.fonts.load('800 80px "Bricolage Grotesque"'), document.fonts.load('600 40px Geist')]).catch(() => {});
  const W = 1080, H = 1920, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#0B0F14'; x.fillRect(0, 0, W, H);
  const g = x.createRadialGradient(W, 0, 0, W, 0, 1200); g.addColorStop(0, accent + '44'); g.addColorStop(1, accent + '00');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.lineCap = 'round'; x.strokeStyle = accent; x.lineWidth = 20; x.beginPath(); x.arc(140, 170, 46, 0.7, Math.PI * 2 - 0.7); x.stroke();
  x.fillStyle = '#F3F6F8'; x.beginPath(); x.arc(142, 170, 13, 0, 7); x.fill();
  x.font = '800 78px "Bricolage Grotesque", sans-serif'; x.letterSpacing = '-3px'; x.textBaseline = 'middle'; x.fillText('clique', 220, 174);
  x.fillStyle = accent; x.fillText('bet', 220 + x.measureText('clique').width, 174); x.letterSpacing = '0px';
  x.textBaseline = 'alphabetic';
  return { c, x, W, H };
}
async function deliver(c, name, title) {
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Image enregistrée : partage-la dans ta story ou ton groupe.', 'ok');
}
const hex6 = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : '#D7FF3E');

// Ma journée en chiffres : on met en avant ce qui valorise (les ratés et les oublis restent dans l'app)
export async function shareDayStats(st, r) {
  const accent = hex6(cssVar('--volt', '#D7FF3E'));
  const { c, x, W, H } = await story(accent);
  const league = r && r.league ? r.league.name : null;
  x.fillStyle = '#93A1B0'; x.font = FONT.body(40); x.fillText(`${S.me.username} · Journée ${st.matchday}${league ? ' · ' + league : ''}`, 90, 330, W - 180);
  let y = 470;
  if (st.title) {
    x.font = '150px serif'; x.fillText(st.title.emoji, 80, y + 60);
    x.fillStyle = '#F3F6F8'; x.font = '800 118px "Bricolage Grotesque", sans-serif'; x.letterSpacing = '-4px'; x.fillText(st.title.name, 280, y, W - 370); x.letterSpacing = '0px';
    x.fillStyle = accent; x.font = FONT.body(42, 600); x.fillText(st.title.why, 286, y + 70, W - 376);
    y += 190;
  }
  // Le gros chiffre
  x.fillStyle = '#131A22'; x.beginPath(); x.roundRect(70, y, W - 140, 300, 36); x.fill();
  x.fillStyle = accent; x.font = FONT.disp(230); x.fillText(pts(st.pts), 110, y + 225);
  const wPts = x.measureText(pts(st.pts)).width;
  x.fillStyle = '#F3F6F8'; x.font = FONT.disp(70, 700); x.fillText('points', 130 + wPts, y + 150);
  x.fillStyle = '#93A1B0'; x.font = FONT.body(38); x.fillText(st.rank && st.players ? `${nth(st.rank)} sur ${st.players.toLocaleString('fr-FR')} joueurs` : 'sur la journée', 130 + wPts, y + 215, W - 250 - wPts);
  y += 340;
  // Les chiffres qui valorisent, dans l'ordre de ce qui impressionne le plus
  const cand = [
    st.exact ? [st.exact, st.exact > 1 ? 'scores exacts' : 'score exact'] : null,
    st.daring ? [st.daring, st.daring > 1 ? 'paris osés réussis' : 'pari osé réussi'] : null,
    st.finished ? [`${st.won}/${st.finished}`, 'pronos gagnants'] : null,
    st.duel && st.duel.won ? [st.duel.won, st.duel.won > 1 ? 'duels gagnés' : 'duel gagné'] : null,
    st.wagers && st.wagers.won ? [st.wagers.won, st.wagers.won > 1 ? 'paris de potes gagnés' : 'pari de potes gagné'] : null,
    st.rate != null && st.rate >= 50 ? [`${st.rate} %`, 'de réussite'] : null,
    st.bonus ? [st.bonus, 'bonus ×2 réussi' + (st.bonus > 1 ? 's' : '')] : null,
    st.coaching ? [st.coaching, 'coaching payant'] : null,
    st.watched ? [st.watched, st.watched > 1 ? 'matchs regardés' : 'match regardé'] : null,
    st.posted === st.matches ? [`${st.posted}/${st.matches}`, 'pronos posés'] : null,
  ].filter(Boolean).slice(0, 6);
  const cols = 2, bw = (W - 140 - 24) / cols, bh = 200;
  cand.forEach(([v, label], i) => {
    const bx = 70 + (i % cols) * (bw + 24), by = y + Math.floor(i / cols) * (bh + 24);
    x.fillStyle = '#131A22'; x.beginPath(); x.roundRect(bx, by, bw, bh, 30); x.fill();
    x.fillStyle = '#F3F6F8'; x.font = FONT.disp(104); x.fillText(String(v), bx + 36, by + 112);
    x.fillStyle = '#93A1B0'; x.font = FONT.body(36); x.fillText(label, bx + 36, by + 166, bw - 60);
  });
  y += Math.ceil(cand.length / cols) * (bh + 24) + 30;
  if (st.best && y < H - 380) {
    const b = st.best, hn = S.teams.get(b.homeId).name, an = S.teams.get(b.awayId).name;
    x.fillStyle = '#93A1B0'; x.font = FONT.body(38); x.fillText('Mon meilleur coup', 90, y + 20);
    x.fillStyle = '#F3F6F8'; x.font = FONT.disp(72, 700); x.fillText(`${hn} ${b.score} ${an}`, 90, y + 104, W - 380);
    x.fillStyle = accent; x.textAlign = 'right'; x.font = FONT.disp(88); x.fillText(pts(b.pts), W - 90, y + 104); x.textAlign = 'left';
  }
  x.fillStyle = '#F3F6F8'; x.font = FONT.disp(60, 700); x.fillText('Le foot se joue aussi entre potes.', 90, H - 190);
  x.fillStyle = '#93A1B0'; x.font = FONT.body(36); x.fillText(location.host, 90, H - 120);
  await deliver(c, `cliquebet-ma-journee-${st.matchday}.png`, `Ma journée ${st.matchday}`);
}

// Ma médaille : le disque métal, le palier, le statut
export async function shareMedal(m, status) {
  const accent = hex6(cssVar('--volt', '#D7FF3E'));
  const { c, x, W, H } = await story(accent);
  const metal = { 1: ['#E6A877', '#8A5530', '#5A3A22'], 2: ['#F1F5F9', '#8D9AA8', '#46515F'], 3: ['#FFE08A', '#C98A12', '#6B4A0C'], 4: ['#D5F6FF', '#6C8CFF', '#2B3A7A'] }[m.tiers.length === 1 ? 3 : m.tier] || ['#3A4656', '#1F2935', '#1B2430'];
  x.fillStyle = '#93A1B0'; x.font = FONT.body(40); x.fillText(`${S.me.username} · médaille débloquée`, 90, 330, W - 180);
  const cx = W / 2, cy = 760, R = 290;
  const ring = x.createConicGradient(3.75, cx, cy);
  [0, 0.22, 0.45, 0.7, 1].forEach((s, i) => ring.addColorStop(s, metal[i % 2]));
  x.fillStyle = ring; x.beginPath(); x.arc(cx, cy, R, 0, 7); x.fill();
  x.fillStyle = metal[2]; x.beginPath(); x.arc(cx, cy, R * 0.82, 0, 7); x.fill();
  const shine = x.createRadialGradient(cx - 90, cy - 120, 0, cx - 90, cy - 120, 300); shine.addColorStop(0, 'rgba(255,255,255,.3)'); shine.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = shine; x.beginPath(); x.arc(cx, cy, R * 0.82, 0, 7); x.fill();
  x.textAlign = 'center'; x.font = '250px serif'; x.fillStyle = '#F3F6F8'; x.fillText(m.emoji, cx, cy + 88);
  x.fillStyle = metal[0]; x.font = FONT.body(46, 700); x.fillText((m.tierName || '').toUpperCase(), cx, cy + R + 100);
  x.fillStyle = '#F3F6F8'; x.font = '800 112px "Bricolage Grotesque", sans-serif'; x.letterSpacing = '-4px'; x.fillText(m.name, cx, cy + R + 230, W - 160); x.letterSpacing = '0px';
  x.fillStyle = '#93A1B0'; x.font = FONT.body(42); x.fillText(m.desc, cx, cy + R + 310, W - 160);
  x.fillStyle = accent; x.font = FONT.disp(64, 700); x.fillText(`${m.best ? 'Record' : 'Compteur'} : ${m.value.toLocaleString('fr-FR')}`, cx, cy + R + 410, W - 160);
  if (status) { x.fillStyle = '#F3F6F8'; x.font = FONT.body(42, 600); x.fillText(`${status.emoji} ${status.name} · ${status.stars} étoile${status.stars > 1 ? 's' : ''}`, cx, cy + R + 500, W - 160); }
  x.textAlign = 'left';
  x.fillStyle = '#F3F6F8'; x.font = FONT.disp(60, 700); x.fillText('Le foot se joue aussi entre potes.', 90, H - 190);
  x.fillStyle = '#93A1B0'; x.font = FONT.body(36); x.fillText(location.host, 90, H - 120);
  await deliver(c, `cliquebet-medaille-${m.key}.png`, m.name);
}
