// Carte à partager (format story 1080×1920) : le bilan de la journée de la clique.
import { S, toast, pts, nth } from './lib.js';
import { drawLockup } from './brand.js';

export async function shareCard(r, league) {
  await Promise.all([document.fonts.load('900 extra-condensed 80px Archivo'), document.fonts.load('600 40px Archivo')]).catch(() => {});
  const W = 1080, H = 1920, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const disp = (s) => `900 extra-condensed ${Math.round(s * 1.16)}px Archivo, "Arial Narrow", sans-serif`, body = (s, w = 600) => `${w} ${s}px Archivo, system-ui, sans-serif`;
  x.fillStyle = '#0B0C0E'; x.fillRect(0, 0, W, H);
  const g = x.createRadialGradient(W, 0, 0, W, 0, 1100); g.addColorStop(0, 'rgba(255,74,18,.22)'); g.addColorStop(1, 'rgba(255,74,18,0)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  drawLockup(x, 84, 110, 112, '#FF4A12');
  x.textBaseline = 'alphabetic';
  x.fillStyle = '#A0A3A9'; x.font = body(40); x.fillText(`${league ? league.name : 'Ma clique'} · Journée ${r.matchday}`, 90, 330);
  x.fillStyle = '#F1F0EC'; x.font = '900 extra-condensed 165px Archivo, sans-serif'; x.fillText('LE BILAN', 90, 480);
  // Classement de la journée
  const all = r.league.day, mine = all.find((u) => u.userId === S.me.id);
  const rows = all.length <= 6 || !mine || all.indexOf(mine) < 6 ? all.slice(0, 6) : [...all.slice(0, 5), mine];
  let y = 590;
  rows.forEach((u) => {
    const me = u.userId === S.me.id;
    x.fillStyle = me ? 'rgba(255,74,18,.16)' : '#15171A';
    x.beginPath(); x.roundRect(70, y, W - 140, 112, 14); x.fill();
    if (me) { x.fillStyle = '#FF4A12'; x.beginPath(); x.roundRect(70, y, 12, 112, 6); x.fill(); }
    x.fillStyle = u.rank === 1 ? '#FFC53D' : '#A0A3A9'; x.font = disp(64); x.textAlign = 'center'; x.fillText(u.rank, 150, y + 78);
    x.font = '56px serif'; x.fillText(u.emoji || '⚽', 250, y + 76);
    x.textAlign = 'left'; x.fillStyle = '#F1F0EC'; x.font = body(46, 700); x.fillText(u.name.slice(0, 16), 310, y + 73);
    x.textAlign = 'right'; x.font = disp(76); x.fillStyle = me ? '#FF4A12' : '#F1F0EC'; x.fillText(pts(u.total), W - 110, y + 82);
    x.textAlign = 'left';
    y += 128;
  });
  const me = r.league.general.find((u) => u.userId === S.me.id), first = r.league.general[0];
  y += 30;
  x.fillStyle = '#A0A3A9'; x.font = body(40); x.fillText('Au général', 90, y);
  x.fillStyle = '#F1F0EC'; x.font = disp(84);
  x.fillText(first ? `${first.userId === S.me.id ? 'Je suis' : first.name + ' est'} en tête (${first.total} pts)` : '', 90, y + 96, W - 180);
  if (me && first && me.userId !== first.userId) { x.fillStyle = '#FF4A12'; x.font = disp(64, 700); x.fillText(`Moi : ${nth(me.rank)} sur ${r.league.general.length}, ${me.total} pts`, 90, y + 180, W - 180); }
  if (r.coach) { x.fillStyle = '#A0A3A9'; x.font = body(36); x.fillText(`🤖 Le Coach (l'algorithme) : ${r.coach.total} pts sur la journée`, 90, y + 262, W - 180); }
  x.fillStyle = '#F1F0EC'; x.font = disp(60, 700); x.fillText('ASSUME TON PRONO', 90, H - 190);
  x.fillStyle = '#A0A3A9'; x.font = body(36); x.fillText(league ? `${location.host} · code ${league.code}` : location.host, 90, H - 120);
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  const file = new File([blob], `cliquebet-j${r.matchday}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: `Bilan J${r.matchday}` }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Image enregistrée : partage-la dans ta story ou ton groupe.', 'ok');
}

// --- Cartes perso : mes stats de la journée, ma médaille ---------------------------------
const cssVar = (name, fallback) => (getComputedStyle(document.documentElement).getPropertyValue(name) || '').trim() || fallback;
const FONT = { disp: (s) => `900 extra-condensed ${Math.round(s * 1.16)}px Archivo, "Arial Narrow", sans-serif`, body: (s, w = 600) => `${w} ${s}px Archivo, system-ui, sans-serif` };
async function story(accent) {
  await Promise.all([document.fonts.load('900 extra-condensed 80px Archivo'), document.fonts.load('600 40px Archivo')]).catch(() => {});
  const W = 1080, H = 1920, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#0B0C0E'; x.fillRect(0, 0, W, H);
  const g = x.createRadialGradient(W, 0, 0, W, 0, 1200); g.addColorStop(0, accent + '44'); g.addColorStop(1, accent + '00');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  drawLockup(x, 84, 110, 112, accent);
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
const hex6 = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : '#FF4A12');

// Ma journée en chiffres : on met en avant ce qui valorise (les ratés et les oublis restent dans l'app)
export async function shareDayStats(st, r) {
  const accent = hex6(cssVar('--volt', '#FF4A12'));
  const { c, x, W, H } = await story(accent);
  const league = r && r.league ? r.league.name : null;
  x.fillStyle = '#A0A3A9'; x.font = FONT.body(40); x.fillText(`${S.me.username} · Journée ${st.matchday}${league ? ' · ' + league : ''}`, 90, 330, W - 180);
  let y = 470;
  if (st.title) {
    x.font = '150px serif'; x.fillText(st.title.emoji, 80, y + 60);
    x.fillStyle = '#F1F0EC'; x.font = '900 extra-condensed 148px Archivo, sans-serif'; x.fillText(st.title.name.toUpperCase(), 280, y, W - 370);
    x.fillStyle = accent; x.font = FONT.body(42, 600); x.fillText(st.title.why, 286, y + 70, W - 376);
    y += 190;
  }
  // Le gros chiffre
  x.fillStyle = '#15171A'; x.beginPath(); x.roundRect(70, y, W - 140, 300, 18); x.fill();
  x.fillStyle = accent; x.font = FONT.disp(230); x.fillText(pts(st.pts), 110, y + 225);
  const wPts = x.measureText(pts(st.pts)).width;
  x.fillStyle = '#F1F0EC'; x.font = FONT.disp(70, 700); x.fillText('points', 130 + wPts, y + 150);
  x.fillStyle = '#A0A3A9'; x.font = FONT.body(38); x.fillText(st.rank && st.players ? `${nth(st.rank)} sur ${st.players.toLocaleString('fr-FR')} joueurs` : 'sur la journée', 130 + wPts, y + 215, W - 250 - wPts);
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
    x.fillStyle = '#15171A'; x.beginPath(); x.roundRect(bx, by, bw, bh, 15); x.fill();
    x.fillStyle = '#F1F0EC'; x.font = FONT.disp(104); x.fillText(String(v), bx + 36, by + 112);
    x.fillStyle = '#A0A3A9'; x.font = FONT.body(36); x.fillText(label, bx + 36, by + 166, bw - 60);
  });
  y += Math.ceil(cand.length / cols) * (bh + 24) + 30;
  if (st.best && y < H - 380) {
    const b = st.best, hn = S.teams.get(b.homeId).name, an = S.teams.get(b.awayId).name;
    x.fillStyle = '#A0A3A9'; x.font = FONT.body(38); x.fillText('Mon meilleur coup', 90, y + 20);
    x.fillStyle = '#F1F0EC'; x.font = FONT.disp(72, 700); x.fillText(`${hn} ${b.score} ${an}`, 90, y + 104, W - 380);
    x.fillStyle = accent; x.textAlign = 'right'; x.font = FONT.disp(88); x.fillText(pts(b.pts), W - 90, y + 104); x.textAlign = 'left';
  }
  x.fillStyle = '#F1F0EC'; x.font = FONT.disp(60, 700); x.fillText('ASSUME TON PRONO', 90, H - 190);
  x.fillStyle = '#A0A3A9'; x.font = FONT.body(36); x.fillText(location.host, 90, H - 120);
  await deliver(c, `cliquebet-ma-journee-${st.matchday}.png`, `Ma journée ${st.matchday}`);
}

// Ma médaille : le disque métal, le palier, le statut
export async function shareMedal(m, status) {
  const accent = hex6(cssVar('--volt', '#FF4A12'));
  const { c, x, W, H } = await story(accent);
  const metal = { 1: ['#E6A877', '#8A5530', '#5A3A22'], 2: ['#F1F5F9', '#8D9AA8', '#46515F'], 3: ['#FFE08A', '#C98A12', '#6B4A0C'], 4: ['#D5F6FF', '#6C8CFF', '#2B3A7A'] }[m.tiers.length === 1 ? 3 : m.tier] || ['#4A4E55', '#24272B', '#1F2226'];
  x.fillStyle = '#A0A3A9'; x.font = FONT.body(40); x.fillText(`${S.me.username} · médaille débloquée`, 90, 330, W - 180);
  const cx = W / 2, cy = 760, R = 290;
  const ring = x.createConicGradient(3.75, cx, cy);
  [0, 0.22, 0.45, 0.7, 1].forEach((s, i) => ring.addColorStop(s, metal[i % 2]));
  x.fillStyle = ring; x.beginPath(); x.arc(cx, cy, R, 0, 7); x.fill();
  x.fillStyle = metal[2]; x.beginPath(); x.arc(cx, cy, R * 0.82, 0, 7); x.fill();
  const shine = x.createRadialGradient(cx - 90, cy - 120, 0, cx - 90, cy - 120, 300); shine.addColorStop(0, 'rgba(255,255,255,.3)'); shine.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = shine; x.beginPath(); x.arc(cx, cy, R * 0.82, 0, 7); x.fill();
  x.textAlign = 'center'; x.font = '250px serif'; x.fillStyle = '#F1F0EC'; x.fillText(m.emoji, cx, cy + 88);
  x.fillStyle = metal[0]; x.font = FONT.body(46, 700); x.fillText((m.tierName || '').toUpperCase(), cx, cy + R + 100);
  x.fillStyle = '#F1F0EC'; x.font = '900 extra-condensed 140px Archivo, sans-serif'; x.fillText(m.name.toUpperCase(), cx, cy + R + 230, W - 160);
  x.fillStyle = '#A0A3A9'; x.font = FONT.body(42); x.fillText(m.desc, cx, cy + R + 310, W - 160);
  x.fillStyle = accent; x.font = FONT.disp(64, 700); x.fillText(`${m.best ? 'Record' : 'Compteur'} : ${m.value.toLocaleString('fr-FR')}`, cx, cy + R + 410, W - 160);
  if (status) { x.fillStyle = '#F1F0EC'; x.font = FONT.body(42, 600); x.fillText(`${status.emoji} ${status.name} · ${status.stars} étoile${status.stars > 1 ? 's' : ''}`, cx, cy + R + 500, W - 160); }
  x.textAlign = 'left';
  x.fillStyle = '#F1F0EC'; x.font = FONT.disp(60, 700); x.fillText('ASSUME TON PRONO', 90, H - 190);
  x.fillStyle = '#A0A3A9'; x.font = FONT.body(36); x.fillText(location.host, 90, H - 120);
  await deliver(c, `cliquebet-medaille-${m.key}.png`, m.name);
}

// La palette tactique d'un club : le terrain, les onze pions, le système
export async function shareBoard(b) {
  const accent = hex6(cssVar('--volt', '#FF4A12')), club = hex6(b.color || accent);
  const { c, x, W } = await story(accent);
  x.fillStyle = '#A0A3A9'; x.font = FONT.body(40); x.fillText(b.label, 90, 330, W - 180);
  x.fillStyle = '#F1F0EC'; x.font = FONT.disp(120); x.fillText(b.name.toUpperCase(), 90, 465, W - 180);
  if (b.formation) { x.fillStyle = accent; x.font = FONT.disp(84); x.fillText(b.formation, 90, 570); }
  // Terrain
  const px = 90, py = 640, pw = W - 180, ph = 1130, u = pw / 68, v = ph / 88;
  x.fillStyle = '#12301F'; x.beginPath(); x.roundRect(px, py, pw, ph, 20); x.fill();
  x.strokeStyle = 'rgba(255,255,255,.34)'; x.lineWidth = 4;
  const rect = (a, b2, w, h2) => x.strokeRect(px + a * u, py + b2 * v, w * u, h2 * v);
  rect(2, 2, 64, 84); rect(17, 2, 34, 13.5); rect(26, 2, 16, 5); rect(17, 72.5, 34, 13.5); rect(26, 81, 16, 5);
  x.beginPath(); x.moveTo(px + 2 * u, py + 44 * v); x.lineTo(px + 66 * u, py + 44 * v); x.stroke();
  x.beginPath(); x.ellipse(px + 34 * u, py + 44 * v, 7.6 * u, 7.6 * u, 0, 0, Math.PI * 2); x.stroke();
  // Pions
  const lumOf = (hx) => { const n = parseInt(hx.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  const ink = lumOf(club) > 0.6 ? '#0B0C0E' : '#FFFFFF';
  x.textAlign = 'center';
  for (const p of b.players) {
    const cx = px + (p.x / 100) * pw, cy = py + (p.y / 100) * ph;
    x.fillStyle = club; x.beginPath(); x.arc(cx, cy - 14, 46, 0, Math.PI * 2); x.fill();
    x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = 5; x.stroke();
    x.fillStyle = ink; x.font = FONT.disp(46); x.fillText(String(p.num || ''), cx, cy + 4);
    x.font = FONT.body(30, 700);
    const w = Math.min(230, x.measureText(p.name).width + 24);
    x.fillStyle = 'rgba(11,12,14,.82)'; x.beginPath(); x.roundRect(cx - w / 2, cy + 40, w, 44, 8); x.fill();
    x.fillStyle = '#F1F0EC'; x.fillText(p.name, cx, cy + 72, 206);
  }
  x.textAlign = 'left';
  x.fillStyle = '#A0A3A9'; x.font = FONT.body(34); x.fillText('Palette tactique · Scout Cliquebet', 90, 1850, W - 180);
  await deliver(c, `cliquebet-palette-${b.teamId}.png`, `${b.name} : ${b.label}`);
}
