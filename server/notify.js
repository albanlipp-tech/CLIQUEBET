'use strict';
// Notifications : dans l'app (cloche) et en push sur les appareils abonnés.
// Les envois de masse (rappels, buts, résultats, bilans) ne visent que les joueurs abonnés au push,
// avancent par lots et passent par une file d'attente à débit limité.
const webpush = require('web-push');
const { get, all, allIn, run, tx, getSetting, setSetting, getConfig } = require('./db');
const { now, nowIso } = require('./time');
const { predictionPoints } = require('./scoring');
const board = require('./board');

const HOUR = 3600e3, MIN = 60e3;
const PAGE = 2000;
const pause = () => new Promise((r) => setImmediate(r));
let vapid = null;

function initPush() {
  vapid = getSetting('vapid');
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else if (!vapid) {
    vapid = webpush.generateVAPIDKeys();
    setSetting('vapid', vapid);
    vapid = getSetting('vapid');
  }
  const subject = process.env.VAPID_SUBJECT || (/^https:\/\//.test(process.env.PUBLIC_URL || '') ? process.env.PUBLIC_URL : 'mailto:admin@example.com');
  webpush.setVapidDetails(subject, vapid.publicKey, vapid.privateKey);
  return vapid.publicKey;
}
const publicKey = () => (vapid ? vapid.publicKey : initPush());

// Préférences : chaque type de notification se coupe séparément
const TYPES = {
  remind: 'Rappel 2 h avant un match sans prono',
  goals: 'Buts en direct sur mes pronos',
  halftime: 'Mi-temps : mon coaching est disponible',
  results: 'Points marqués à la fin du match',
  recap: 'Bilan et classement en fin de journée',
  league: 'Ma clique : arrivées, malus, paris de potes',
};
function prefsOf(json) {
  let p = null;
  try { p = json ? JSON.parse(json) : null; } catch { /* préférences illisibles : tout activé */ }
  const out = {};
  for (const k of Object.keys(TYPES)) out[k] = !p || p[k] !== false;
  return out;
}

// --- File d'envoi push ---------------------------------------------------
const queue = [];
let active = 0;
const MAXC = Number(process.env.PUSH_CONCURRENCY) || 60;
function pump() {
  while (active < MAXC && queue.length) {
    const job = queue.shift();
    active++;
    webpush.sendNotification({ endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } }, job.payload, { TTL: job.ttl, urgency: 'high', timeout: 10000 })
      .catch((err) => {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) { try { run('DELETE FROM push_subs WHERE endpoint = ?', job.endpoint); } catch { /* base occupée : on réessaiera au prochain envoi */ } }
        else if (!pump.warned || Date.now() - pump.warned > MIN) { pump.warned = Date.now(); console.warn('[push] échec', err && (err.statusCode || err.message)); }
      })
      .finally(() => { active--; pump(); });
  }
}
// Services de notification des navigateurs (Chrome et Android, Safari et iOS, Firefox, Edge)
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /^android\.googleapis\.com$/];
const outbox = []; // journal des push en mode PUSH=off (tests, démo)
function push(userId, { title, body = '', url = '/', tag }, ttl = 3 * 3600) {
  if (process.env.PUSH === 'off') { if (outbox.length < 5000) outbox.push({ userId, title, body, url }); return; }
  if (!vapid) initPush();
  const payload = JSON.stringify({ title, body, url, tag });
  if (queue.length > 300000) return; // file saturée : on préfère perdre un push que la mémoire du serveur
  for (const s of all('SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ? LIMIT 5', userId)) queue.push({ ...s, payload, ttl });
  pump();
}
const pending = () => queue.length + active;

// Synchro télé : ce qui dévoile un match en cours (but, mi-temps, résultat) attend le retard réglé par le joueur.
// Les minuteries vivent en mémoire : un redémarrage du serveur pendant l'attente fait perdre ces quelques notifications.
function later(userId, fn) {
  const d = require('./tvsync').delayOf(userId);
  if (!d) return fn();
  const t = setTimeout(() => { try { fn(); } catch (e) { console.warn('[notif différée]', e.message); } }, d * 1000);
  if (t.unref) t.unref();
}

function store(userId, { title, body = '', url = '/' }) {
  run('INSERT INTO notifications(user_id, title, body, url, created_at) VALUES(?,?,?,?,?)', userId, title, body, url, nowIso());
  run('DELETE FROM notifications WHERE user_id = ? AND id <= (SELECT id FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1 OFFSET 60)', userId, userId);
}

// Notification individuelle (cloche + push), en respectant les préférences du joueur
function notify(userId, msg, type = null) {
  if (type) {
    const u = get('SELECT prefs FROM users WHERE id = ?', userId);
    if (!u || !prefsOf(u.prefs)[type]) return false;
  }
  store(userId, msg);
  push(userId, msg);
  return true;
}

// Parcourt par pages les joueurs abonnés au push
async function eachPushUser(fn) {
  let last = 0;
  for (;;) {
    const page = all('SELECT DISTINCT s.user_id AS id, u.prefs, u.fav_team FROM push_subs s JOIN users u ON u.id = s.user_id WHERE s.user_id > ? ORDER BY s.user_id LIMIT ?', last, PAGE);
    if (!page.length) break;
    last = page[page.length - 1].id;
    await fn(page.map((u) => ({ id: u.id, prefs: prefsOf(u.prefs), favTeam: u.fav_team })));
    await pause();
  }
}

const clubs = require('./clubs');
const teamName = (id) => board.cached(`tn:${id}`, 600000, () => (get('SELECT name FROM teams WHERE id = ?', id) || {}).name || '?');
const label = (m) => `${teamName(m.home_id)} – ${teamName(m.away_id)}`;
const hhmm = (iso) => new Intl.DateTimeFormat('fr-FR', { timeZone: process.env.TZ_DISPLAY || 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', 'h');
const pts = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)} pt${Math.abs(n) > 1 ? 's' : ''}`;
const nth = (n) => (n === 1 ? '1er' : `${n}e`);
const KIND = { upset: 'score exact contre la cote 🔥', exact: 'score exact 🎯', diff: 'bon écart', result: 'bon résultat', miss: 'raté' };

// --- Rappel 2 h avant le coup d'envoi pour les joueurs sans prono --------
async function sendReminders() {
  const t = now();
  const soon = all(`SELECT id, matchday, kickoff, home_id, away_id FROM matches WHERE status = 'scheduled' AND kickoff > ? AND kickoff <= ? ORDER BY kickoff`,
    new Date(t).toISOString(), new Date(t + 2 * HOUR).toISOString());
  if (!soon.length) return 0;
  const ids = soon.map((m) => m.id);
  let sent = 0;
  await eachPushUser((users) => {
    const who = users.filter((u) => u.prefs.remind).map((u) => u.id);
    if (!who.length) return;
    const fav = new Map(users.map((u) => [u.id, u.favTeam]));
    const skip = new Set();
    for (const r of allIn('SELECT user_id, match_id FROM predictions WHERE user_id IN (??) AND match_id IN (??)', who, ids)) skip.add(`${r.user_id}:${r.match_id}`);
    for (const r of allIn('SELECT user_id, match_id FROM reminders WHERE user_id IN (??) AND match_id IN (??)', who, ids)) skip.add(`${r.user_id}:${r.match_id}`);
    tx(() => {
      for (const id of who) {
        const missing = soon.filter((m) => !skip.has(`${id}:${m.id}`));
        if (!missing.length) continue;
        missing.forEach((m) => run('INSERT OR IGNORE INTO reminders(user_id, match_id) VALUES(?,?)', id, m.id));
        const url = `/#/pronos/${missing[0].matchday}`;
        // Mode supporter : si son club joue, le rappel parle sa langue
        const club = fav.get(id), own = club && missing.find((m) => m.home_id === club || m.away_id === club), pack = own ? clubs.packOf(club) : null;
        const msg = missing.length === 1
          ? { title: `⏰ ${label(missing[0])} à ${hhmm(missing[0].kickoff)}`, body: pack ? `${pack.p ? `${pack.p.hurry} ` : ''}${own.home_id === club ? pack.homeLine : pack.hype} Ton prono n'est pas posé, il te reste moins de 2 h. ${pack.cry}` : 'Toujours pas de prono. Moins de 2 h avant le coup d\'envoi : après, c\'est verrouillé.', url }
          : { title: `⏰ ${missing.length} matchs sans prono`, body: (pack ? `${pack.cry} ` : '') + missing.map((m) => `${label(m)} (${hhmm(m.kickoff)})`).join(' · ') + ' : coup d\'envoi dans moins de 2 h.', url };
        if (pack && pack.p && missing.length > 1) msg.body = `${pack.p.hurry} ${msg.body.replace(`${pack.cry} `, '')} ${pack.cry}`;
        store(id, msg); push(id, msg);
        sent++;
      }
    });
  });
  return sent;
}

// --- Évolution du score : où en est ton prono à l'instant T --------------
function standing(p, m, cfg) {
  const r = predictionPoints(p, m, cfg);
  const what = r.kind === 'miss' ? 'pour l\'instant 0 pt' : `pour l'instant ${pts(r.pts)} (${KIND[r.kind]}${r.doubled ? ', bonus ×2' : ''}${r.daring ? ', prime d\'audace' : ''}${r.wild ? ', score fou' : ''})`;
  return `Ton prono ${p.home}-${p.away} : ${what}.`;
}
async function sendScoreUpdates() {
  const events = all('SELECT * FROM score_events WHERE sent = 0 ORDER BY id');
  if (!events.length) return 0;
  run('UPDATE score_events SET sent = 1 WHERE sent = 0');
  run('DELETE FROM score_events WHERE created_at < ?', new Date(now() - 48 * HOUR).toISOString());
  const cfg = getConfig();
  const t = now();
  let sent = 0;
  // Si plusieurs changements du même match attendent, seul le dernier compte
  const latest = new Map(events.map((e) => [e.match_id, e]));
  for (const e of latest.values()) {
    if (t - Date.parse(e.created_at) > 10 * MIN) continue; // trop tard pour être utile
    const m = get('SELECT * FROM matches WHERE id = ?', e.match_id);
    if (!m) continue;
    const cur = { ...m, home_score: e.home_score, away_score: e.away_score };
    const refused = e.prev_home != null && e.home_score + e.away_score < e.prev_home + e.prev_away;
    const title = `${refused ? '❌ But refusé' : '⚽ But'} · ${teamName(m.home_id)} ${e.home_score}-${e.away_score} ${teamName(m.away_id)}${e.clock ? ` (${e.clock})` : ''}`;
    const total = get('SELECT COUNT(*) AS c FROM predictions p WHERE p.match_id = ? AND EXISTS (SELECT 1 FROM push_subs s WHERE s.user_id = p.user_id)', m.id).c;
    let last = 0;
    for (;;) {
      const rows = all(
        `SELECT p.user_id, p.home, p.away, p.bonus, p.malus, p.fan, p.ht, u.prefs FROM predictions p JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ? AND p.user_id > ? AND EXISTS (SELECT 1 FROM push_subs s WHERE s.user_id = p.user_id) ORDER BY p.user_id LIMIT ?`, m.id, last, PAGE);
      if (!rows.length) break;
      last = rows[rows.length - 1].user_id;
      for (const p of rows) {
        if (!prefsOf(p.prefs).goals) continue;
        let body = standing(p, cur, cfg);
        if (total <= 20000) { // position en direct dans sa clique (au-delà, on privilégie la vitesse d'envoi)
          const lg = get('SELECT l.id, l.name FROM leagues l JOIN league_members lm ON lm.league_id = l.id WHERE lm.user_id = ? ORDER BY lm.joined_at LIMIT 1', p.user_id);
          if (lg) {
            const b = board.leagueBoard(lg.id, { matchday: m.matchday }).rows;
            const me = b.find((r) => r.userId === p.user_id);
            if (me && b.length > 1) body += ` En direct sur la journée : ${nth(me.rank)} sur ${b.length} dans ${lg.name} (${me.total} pt${Math.abs(me.total) > 1 ? 's' : ''}).`;
          }
        }
        later(p.user_id, () => push(p.user_id, { title, body, url: `/#/match/${m.matchday}/${m.id}`, tag: `m${m.id}` }, 300));
        sent++;
      }
      await pause();
    }
  }
  return sent;
}

// --- Mi-temps : le coaching est ouvert --------------------------------------
// Une seule notification par match, aux joueurs qui ont un prono dessus et n'ont pas encore utilisé leur coaching de la journée.
async function sendHalftime() {
  const ms = all(`SELECT * FROM matches WHERE status = 'live' AND clock = 'MT' AND ht_notified = 0`);
  if (!ms.length) return 0;
  const cfg = getConfig();
  let sent = 0;
  for (const m of ms) {
    run('UPDATE matches SET ht_notified = 1 WHERE id = ?', m.id);
    if (!(cfg.halftimeChange > 0) || m.home_score == null) continue;
    const title = `⏸️ Mi-temps · ${teamName(m.home_id)} ${m.home_score}-${m.away_score} ${teamName(m.away_id)}`;
    let last = 0;
    for (;;) {
      const rows = all(
        `SELECT p.user_id, p.home, p.away, p.bonus, p.malus, p.fan, p.ht, u.prefs FROM predictions p JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ? AND p.user_id > ? AND EXISTS (SELECT 1 FROM push_subs s WHERE s.user_id = p.user_id)
           AND NOT EXISTS (SELECT 1 FROM ht_uses x WHERE x.user_id = p.user_id AND x.matchday = ?) ORDER BY p.user_id LIMIT ?`, m.id, last, m.matchday, PAGE);
      if (!rows.length) break;
      last = rows[rows.length - 1].user_id;
      for (const p of rows) {
        if (!prefsOf(p.prefs).halftime) continue;
        /* pas de retard ici : la fenêtre de coaching se ferme à la reprise réelle */ push(p.user_id, { title, body: `${standing(p, m, cfg)} Coaching de mi-temps : tu peux changer ce prono, une seule fois sur la journée, jusqu'à la reprise.`, url: `/#/match/${m.matchday}/${m.id}/direct`, tag: `ht${m.id}` }, 900);
        sent++;
      }
      await pause();
    }
  }
  return sent;
}

// --- Fin de match : points marqués ---------------------------------------
async function sendResults(matches) {
  const t = now();
  const fresh = (matches || []).filter((m) => m.status === 'finished' && t - Date.parse(m.kickoff) < 12 * HOUR); // pas de notif pour l'historique
  if (!fresh.length) return 0;
  const cfg = getConfig();
  const ids = fresh.map((m) => m.id);
  const byId = new Map(fresh.map((m) => [m.id, m]));
  const score = (m) => `${teamName(m.home_id)} ${m.home_score}-${m.away_score} ${teamName(m.away_id)}`;
  let sent = 0;
  await eachPushUser((users) => {
    const who = users.filter((u) => u.prefs.results).map((u) => u.id);
    if (!who.length) return;
    const fav = new Map(users.map((u) => [u.id, u.favTeam]));
    const mine = new Map();
    for (const p of allIn('SELECT user_id, match_id, home, away, bonus, malus, fan, ht, ht_home, ht_away FROM predictions WHERE user_id IN (??) AND match_id IN (??)', who, ids)) {
      if (!mine.has(p.user_id)) mine.set(p.user_id, []);
      mine.get(p.user_id).push(p);
    }
    tx(() => {
      for (const [id, preds] of mine) {
        let total = 0;
        const lines = preds.map((p) => {
          const m = byId.get(p.match_id);
          const r = predictionPoints(p, m, cfg);
          total += r.pts;
          const pack = r.fan ? clubs.packOf(fav.get(id)) : null;
          return `${score(m)} : ${r.pts ? pts(r.pts) : '0 pt'} (${KIND[r.kind]}${r.doubled ? ', bonus ×2' : ''}${r.daring ? `, prime d'audace +${r.daring}` : ''}${r.wild ? ', score fou +1' : ''}${r.fan ? `, bonus supporter${pack ? ` : ${pack.win}` : ''}` : ''})`;
        });
        const msg = {
          title: preds.length === 1 ? `🏁 ${lines[0].split(' : ')[0]} · ${total ? pts(total) : '0 pt'}` : `🏁 ${preds.length} matchs terminés · ${total ? pts(total) : '0 pt'}`,
          body: preds.length === 1 ? `Ton prono ${preds[0].home}-${preds[0].away} : ${lines[0].split(' : ').slice(1).join(' : ')}` : lines.join('\n'),
          url: `/#/pronos/${byId.get(preds[0].match_id).matchday}`,
        };
        // Mode supporter : le verdict dans le parler du club (score exact ou zéro pointé)
        const lingo = (clubs.packOf(fav.get(id)) || {}).p;
        if (lingo) { const best = preds.some((p) => { const k = predictionPoints(p, byId.get(p.match_id), cfg).kind; return k === 'exact' || k === 'upset'; }); if (best) msg.body = `${lingo.great} ${msg.body}`; else if (!total) msg.body = `${msg.body}\n${lingo.fail}`; }
        later(id, () => { store(id, msg); push(id, msg); });
        sent++;
      }
    });
  });
  // Malus : chaque membre touché dans une clique est prévenu
  let n = 0;
  for (const h of allIn('SELECT p.user_id, p.match_id, u.username FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.match_id IN (??) AND p.hit = 1', ids)) {
    const m = byId.get(h.match_id);
    for (const lg of all('SELECT l.id, l.name, lm.joined_at FROM leagues l JOIN league_members lm ON lm.league_id = l.id WHERE lm.user_id = ?', h.user_id)) {
      if (lg.joined_at > m.kickoff) continue;
      for (const v of all('SELECT user_id FROM league_members WHERE league_id = ? AND user_id <> ? AND joined_at <= ?', lg.id, h.user_id, m.kickoff)) {
        later(v.user_id, () => notify(v.user_id, { title: `💣 Malus de ${h.username} : −${cfg.malusPenalty} pts`, body: `${score(m)} : score exact pour ${h.username}, tu perds ${cfg.malusPenalty} points dans ${lg.name}.`, url: '/#/classement' }, 'league'));
        if (++n % 500 === 0) await pause();
      }
    }
  }
  return sent;
}

// --- Fin de journée : ton gain, les scores de ta clique, le général, ton rang
function recapMessage(r) {
  const line = (rows, meId, max) => {
    const top = rows.slice(0, max).map((x) => `${x.rank}. ${x.userId === meId ? 'Toi' : x.name} ${x.total}`);
    const me = rows.find((x) => x.userId === meId);
    if (me && rows.indexOf(me) >= max) top.push(`… ${nth(me.rank)} Toi ${me.total}`);
    return top.join(' · ');
  };
  const body = [];
  if (r.league) {
    body.push(`${r.league.name} — la journée : ${line(r.league.day, r.userId, 5)}`);
    const me = r.league.general.find((x) => x.userId === r.userId);
    body.push(`Général : ${line(r.league.general, r.userId, 5)}${me ? ` → tu es ${nth(me.rank)} sur ${r.league.general.length}` : ''}`);
  }
  if (r.duel && r.duel.state === 'done') {
    const d = r.duel;
    body.unshift(d.me > d.opp.score ? `⚔️ Duel gagné contre ${d.opp.name} (${d.me}-${d.opp.score})` : d.me < d.opp.score ? `⚔️ Duel perdu contre ${d.opp.name} (${d.me}-${d.opp.score})` : `⚔️ Match nul contre ${d.opp.name} (${d.me}-${d.opp.score})`);
  }
  body.push(`Compétition Cliquebet : ${nth(r.global.rank)} sur ${r.global.players.toLocaleString('fr-FR')} (${r.global.total} pts)`);
  return { title: `🏆 Journée ${r.matchday} terminée · ${r.gain ? pts(r.gain) : '0 pt'} pour toi`, body: body.join('\n'), url: `/#/bilan/${r.matchday}` };
}
async function sendRecaps() {
  const t = now();
  const days = all(`
    SELECT matchday AS n, MAX(kickoff) AS last FROM matches WHERE matchday IS NOT NULL AND matchday NOT IN (SELECT matchday FROM recaps)
    GROUP BY matchday
    HAVING SUM(status = 'finished') > 0 AND SUM(status IN ('finished','postponed','cancelled')) = COUNT(*)
       AND SUM(status = 'finished' AND COALESCE(scored_sig, '') = '') = 0`);
  let sent = 0;
  for (const d of days) {
    run('INSERT OR IGNORE INTO recaps(matchday, sent_at) VALUES(?,?)', d.n, nowIso());
    if (t - Date.parse(d.last) > 12 * HOUR) continue; // journée ancienne (import de l'historique) : pas de notif
    board.flush();
    await eachPushUser(async (users) => {
      let i = 0;
      for (const u of users) {
        if (!u.prefs.recap) continue;
        if (++i % 150 === 0) await pause(); // on rend la main régulièrement : les joueurs connectés ne doivent rien sentir
        const r = board.recap({ id: u.id }, d.n);
        if (!r.played && !r.league) continue;
        const msg = recapMessage({ ...r, userId: u.id });
        later(u.id, () => { store(u.id, msg); push(u.id, msg); });
        sent++;
      }
    });
  }
  return sent;
}

module.exports = { PUSH_HOSTS, outbox, initPush, publicKey, TYPES, prefsOf, notify, push, pending, sendReminders, sendScoreUpdates, sendHalftime, sendResults, sendRecaps, recapMessage };
