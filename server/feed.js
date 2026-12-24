'use strict';
// Le fil de la clique : qui a posé ses pronos, qui défie qui, qui doit quoi, qui arrive, la Gazette.
// Rien ici ne dévoile un prono avant le coup d'envoi : on ne compte que les pronos posés.
const { all, get } = require('./db');
const { nowIso } = require('./time');
const leagues = require('./leagues');
const board = require('./board');

function feed(user, leagueId) {
  const lg = leagues.mustBeMember(leagueId, user.id);
  const members = board.membersOf(lg.id), name = new Map(members.map((m) => [m.id, m.username]));
  const who = (id) => name.get(id) || 'Un ancien';
  // Journée ouverte : combien de membres ont tout posé
  const now = nowIso();
  const next = get(`SELECT matchday FROM matches WHERE status = 'scheduled' AND kickoff > ? ORDER BY kickoff LIMIT 1`, now);
  let posted = null;
  if (next && members.length > 1) {
    const ms = all(`SELECT id, kickoff FROM matches WHERE matchday = ? AND status = 'scheduled' AND kickoff > ?`, next.matchday, now);
    const ids = ms.map((m) => m.id), uids = members.map((m) => m.id);
    const counts = new Map(all(`SELECT user_id, COUNT(*) AS c FROM predictions WHERE user_id IN (${uids.map(() => '?').join(',')}) AND match_id IN (${ids.map(() => '?').join(',')}) GROUP BY user_id`, ...uids, ...ids).map((r) => [r.user_id, r.c]));
    posted = {
      matchday: next.matchday, total: members.length, matches: ids.length, kickoff: ms.map((m) => m.kickoff).sort()[0],
      members: members.map((m) => ({ id: m.id, name: m.username, emoji: m.emoji, done: (counts.get(m.id) || 0) >= ids.length, n: counts.get(m.id) || 0 })),
    };
    posted.done = posted.members.filter((m) => m.done).length;
  }
  const items = [];
  // Points des deux parieurs (gagnant d'abord), écrits en toutes lettres pour ne pas se lire comme le score du match
  const ptsLine = (w) => { const win = w.winner_id === w.from_id ? w.score_from : w.score_to, lose = w.winner_id === w.from_id ? w.score_to : w.score_from; return `${win} pt${Math.abs(win) > 1 ? 's' : ''} à ${lose}`; };
  const label = new Map();
  const ml = (id) => { if (!label.has(id)) { const m = get('SELECT h.name AS hn, a.name AS an FROM matches m JOIN teams h ON h.id = m.home_id JOIN teams a ON a.id = m.away_id WHERE m.id = ?', id); label.set(id, m ? `${m.hn} – ${m.an}` : 'un match'); } return label.get(id); };
  for (const w of all('SELECT * FROM wagers WHERE league_id = ? ORDER BY id DESC LIMIT 30', lg.id)) {
    const on = w.scope === 'match' ? ml(w.match_id) : `la journée ${w.matchday}`, stake = w.stake.toLowerCase();
    if (w.status === 'won') { const loser = w.winner_id === w.from_id ? w.to_id : w.from_id; items.push({ at: w.resolved_at || w.created_at, emoji: w.emoji, text: `${who(loser)} doit ${stake} à ${who(w.winner_id)}`, sub: `${on} · ${ptsLine(w)}${w.settled ? ' · réglé' : ''}` }); }
    else if (w.status === 'draw') items.push({ at: w.resolved_at || w.created_at, emoji: '🤝', text: `Égalité entre ${who(w.from_id)} et ${who(w.to_id)}`, sub: `${stake} sur ${on} : personne ne régale` });
    else if (w.status === 'accepted') items.push({ at: w.created_at, emoji: w.emoji, text: `${who(w.from_id)} et ${who(w.to_id)} jouent ${stake}`, sub: `Sur ${on}` });
    else if (w.status === 'pending') items.push({ at: w.created_at, emoji: '⏳', text: `${who(w.from_id)} défie ${who(w.to_id)} : ${stake}`, sub: `Sur ${on} · à relever avant le coup d'envoi` });
    else if (w.status === 'declined') items.push({ at: w.resolved_at || w.created_at, emoji: '🐔', text: `${who(w.to_id)} se dégonfle face à ${who(w.from_id)}`, sub: `${stake} sur ${on}` });
  }
  for (const m of members) items.push({ at: m.joinedAt, emoji: m.id === lg.owner_id ? '🎉' : '👋', text: m.id === lg.owner_id ? `${m.username} crée la clique` : `${m.username} rejoint la clique`, sub: m.invitedBy && name.has(m.invitedBy) ? `Recruté par ${name.get(m.invitedBy)}` : null, url: `#/joueur/${m.id}` });
  for (const g of all('SELECT matchday, created_at FROM gazettes WHERE league_id = ? ORDER BY matchday DESC LIMIT 5', lg.id)) items.push({ at: g.created_at, emoji: '🗞️', text: `La Gazette de la J${g.matchday} est parue`, sub: 'Qui a brillé, qui a coulé', url: `#/bilan/${g.matchday}` });
  items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { posted, items: items.slice(0, 12) };
}

module.exports = { feed };
