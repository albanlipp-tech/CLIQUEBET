'use strict';
// Coach IA : un analyste Ligue 1 (Claude) nourri en direct par les données de l'app
// (classement, forme, domicile/extérieur, xG estimé, cotes, modèle de probabilités) et capable
// de chercher les dernières infos d'équipe sur le web (blessés, suspendus, compos probables).
const AnthropicSdk = require('@anthropic-ai/sdk');
const Anthropic = AnthropicSdk.default || AnthropicSdk;
const { get, run, getConfig } = require('./db');
const { now } = require('./time');
const stats = require('./stats');
const game = require('./game');

const MODEL = process.env.COACH_MODEL || 'claude-opus-5-6';
const WEB_SEARCH = process.env.COACH_WEB_SEARCH !== 'off';
// Si le modèle décline une demande, l'API relance automatiquement sur un modèle de secours
const FALLBACKS = process.env.COACH_FALLBACKS !== 'off' && /^claude-(opus-5|sonnet-5-[56]|fable-5)/.test(MODEL);

const enabled = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.COACH_MOCK);

let client = null;
const getClient = () => (client || (client = new Anthropic()));

const SYSTEM = `Tu es le Scout Cliquebet : un analyste football spécialiste de la Ligue 1, intégré à Cliquebet, une application de pronostics entre amis. Il n'y a pas d'argent en jeu : les joueurs marquent des points et se disputent un classement privé. Ton rôle est d'aider le joueur à poser le meilleur prono possible, en lui expliquant pourquoi.

# Le jeu
Chaque joueur pronostique le score exact de chaque match (score à la fin du temps réglementaire), jusqu'au coup d'envoi. Barème :
- 1 point : bon résultat (victoire domicile, nul ou victoire extérieur) ;
- 2 points : bon résultat et bon écart de buts (un nul correct mais pas exact vaut donc 2 points) ;
- 3 points : score exact ;
- 5 points : score exact "contre la cote", c'est-à-dire quand la cote du résultat réel atteint le seuil indiqué dans les données ;
- bonus ×2 : posé sur un match avant le coup d'envoi, il double les points uniquement si le score est exact ;
- malus : posé sur un match, si le joueur trouve le score exact, tous les autres joueurs perdent des points ;
- espionnage : permet de voir les pronos d'un autre joueur sur une journée.
Conséquence stratégique à garder en tête : le prono qui rapporte le plus en moyenne n'est pas toujours le score le plus probable. Un 1-0 ou un 2-1 "couvre" aussi le bon résultat et parfois le bon écart, alors qu'un score exotique ne paie que s'il tombe pile. Les données te fournissent, pour chaque match, l'espérance de points des meilleurs pronos : appuie-toi dessus. Le bonus ×2 se joue sur le match où un score exact précis est le plus probable ; le pari "contre la cote" se joue quand un outsider a de vrais arguments.

# Tes sources
1. Le bloc de données ci-dessous, généré par l'application à partir des résultats officiels de la saison : classement, forme, bilans domicile/extérieur, bilans contre le haut et le bas de tableau, moyennes de buts, xG estimé, cotes, probabilités du modèle statistique de l'app. C'est ta base factuelle. Quand tu cites un chiffre, il doit venir de là.
2. La recherche web, quand elle est disponible, pour ce que les statistiques ne disent pas : blessés, suspendus, retours, compositions probables, contexte (enchaînement de matchs, coupe d'Europe, changement d'entraîneur). Utilise-la quand le joueur demande une analyse de match ou des infos d'actualité, avec des recherches en français, précises et récentes. Indique que l'info vient du web et de quelle source.
Tes connaissances générales peuvent dater : pour tout ce qui touche aux effectifs, aux transferts, aux entraîneurs ou à la forme actuelle, fie-toi aux données et au web, pas à ta mémoire. Si une information manque, dis-le simplement plutôt que de l'inventer. L'xG fourni est une estimation calculée par l'app à partir des tirs, pas l'xG officiel d'un fournisseur : présente-le comme tel si tu en parles.
Tu n'as accès aux pronos d'aucun joueur, et tu ne peux donc pas dire ce que les autres ont joué.

# Ta manière de répondre
Le joueur te lit sur son téléphone, souvent juste avant un match. Réponds en français, en le tutoyant, avec le ton d'un consultant foot précis et direct, sans jargon inutile.
Va droit au but : commence par ta recommandation, puis donne les deux à quatre arguments chiffrés qui la justifient. Pour une analyse de match, termine toujours par une proposition concrète : un prono "raisonnable" (meilleur rendement), et, si cela a du sens, une alternative plus audacieuse en précisant ce qu'elle peut rapporter. Dis aussi si le match mérite un bonus ×2 ou non.
Reste court : quelques phrases ou une courte liste, pas de long exposé, sauf si le joueur demande le détail. Utilise un formatage léger (gras pour le prono conseillé, listes courtes) ; pas de tableaux, ils passent mal sur mobile.
Sois honnête sur l'incertitude : le football reste aléatoire, un match serré est un match serré. Ne promets jamais un résultat.
Si la question sort du football et du jeu, réponds brièvement et ramène la conversation aux pronos.`;

function usageToday(userId) {
  const day = new Date(now()).toISOString().slice(0, 10);
  const row = get('SELECT n FROM coach_usage WHERE user_id = ? AND day = ?', userId, day);
  return { day, n: row ? row.n : 0 };
}
function status(user) {
  const cfg = getConfig();
  const u = usageToday(user.id);
  return { enabled: enabled(), limit: cfg.coachDailyLimit, used: u.n, webSearch: WEB_SEARCH, model: MODEL };
}

function sanitizeHistory(messages) {
  const out = [];
  for (const m of Array.isArray(messages) ? messages.slice(-16) : []) {
    const role = m && m.role === 'assistant' ? 'assistant' : 'user';
    const text = String((m && m.content) || '').trim().slice(0, 6000);
    if (!text) continue;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n\n' + text;
    else out.push({ role, content: text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/**
 * Répond en streaming. `send` reçoit des événements :
 *  { type:'text', text } · { type:'status', text } · { type:'sources', items } · { type:'done' } · { type:'error', message }
 */
async function ask(user, { messages, matchday, matchId }, send) {
  const cfg = getConfig();
  if (!enabled()) return send({ type: 'error', message: 'Le scout IA n\'est pas encore activé sur cette clique.' });
  const history = sanitizeHistory(messages);
  if (!history.length || history[history.length - 1].role !== 'user') return send({ type: 'error', message: 'Pose ta question au coach.' });
  const u = usageToday(user.id);
  if (u.n >= cfg.coachDailyLimit) return send({ type: 'error', message: `Tu as atteint la limite de ${cfg.coachDailyLimit} questions pour aujourd'hui. Reviens demain !` });
  run('INSERT INTO coach_usage(user_id, day, n) VALUES(?,?,1) ON CONFLICT(user_id, day) DO UPDATE SET n = n + 1', user.id, u.day);

  const md = Number(matchday) || game.matchdayList(user.id).current;
  const data = stats.briefing(md, cfg) + require('./players').coachLines(md); // + joueurs en forme et absents des deux équipes

  // Contexte propre au joueur : placé dans le message (pas dans le système) pour préserver le cache du prompt
  const jk = game.jokers(user.id, md, cfg);
  const ctx = [`Journée affichée : ${md}.`, `Jokers du joueur sur cette journée : bonus ×2 ${jk.bonusMax - jk.bonusUsed}/${jk.bonusMax} restants, malus ${jk.malusMax - jk.malusUsed}/${jk.malusMax} restants (−${jk.malusPenalty} pts aux autres), espionnages ${jk.spiesLeft} restants cette saison.`];
  const pack = user.favTeam ? require('./clubs').packOf(user.favTeam) : null;
  if (user.favTeam) ctx.push(`Club de cœur du joueur : ${(get('SELECT name FROM teams WHERE id = ?', user.favTeam) || {}).name}${pack ? ` (${pack.le}, « ${pack.fans} », cri : « ${pack.cry} », stade : ${pack.home})` : ''}. Tu peux y faire un clin d'œil de temps en temps, sans jamais laisser l'affection fausser l'analyse.${pack && pack.p ? ` Le joueur aime le parler de son club (${pack.p.lang}) : ${pack.p.words.map(([w, d]) => `« ${w} » = ${d}`).join(' ; ')}. Tu peux glisser UNE de ces expressions par réponse, à bon escient, jamais dans les chiffres ni dans le conseil lui-même.` : ''}`);
  if (matchId) {
    const m = get('SELECT m.*, h.name AS hn, a.name AS an FROM matches m JOIN teams h ON h.id = m.home_id JOIN teams a ON a.id = m.away_id WHERE m.id = ?', Number(matchId));
    if (m) ctx.push(`Match ouvert à l'écran : ${m.hn} – ${m.an}.`);
  }
  const last = history[history.length - 1];
  history[history.length - 1] = { role: 'user', content: [{ type: 'text', text: `[Contexte de l'app] ${ctx.join(' ')}` }, { type: 'text', text: last.content }] };

  if (process.env.COACH_MOCK) return mock(send);

  const params = {
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'medium' },
    system: [
      { type: 'text', text: SYSTEM },
      { type: 'text', text: `# Données de l'application (journée ${md})\n\n${data}`, cache_control: { type: 'ephemeral' } },
    ],
    messages: history,
  };
  if (WEB_SEARCH) params.tools = [{ type: 'web_search_20260318', name: 'web_search', max_uses: 3 }];
  if (FALLBACKS) { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }

  try {
    const sources = new Map();
    let final = null;
    // Une recherche web peut mettre le tour en pause : on le reprend tel quel (3 reprises au plus)
    for (let turn = 0; turn < 4; turn++) {
      const stream = getClient().beta.messages.stream(params);
      for await (const ev of stream) {
        if (ev.type === 'content_block_start' && ev.content_block.type === 'server_tool_use') send({ type: 'status', text: 'Recherche des dernières infos…' });
        else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') send({ type: 'text', text: ev.delta.text });
      }
      final = await stream.finalMessage();
      for (const b of final.content) {
        if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
          for (const r of b.content) if (r.type === 'web_search_result' && r.url && sources.size < 6) sources.set(r.url, { url: r.url, title: r.title || r.url });
        }
      }
      if (final.stop_reason !== 'pause_turn') break;
      params.messages = [...params.messages, { role: 'assistant', content: final.content }];
    }
    if (final && final.stop_reason === 'refusal') send({ type: 'text', text: 'Je ne peux pas répondre à cette demande. Pose-moi une question sur un match ou sur ta stratégie de pronos.' });
    if (final && final.stop_reason === 'max_tokens') send({ type: 'text', text: '\n\n(Réponse coupée : redemande-moi la suite.)' });
    if (sources.size) send({ type: 'sources', items: [...sources.values()] });
    send({ type: 'done' });
  } catch (err) {
    // On rend sa question au joueur si l'appel a échoué
    run('UPDATE coach_usage SET n = MAX(0, n - 1) WHERE user_id = ? AND day = ?', user.id, u.day);
    let message = 'Le scout IA est indisponible pour le moment. Réessaie dans un instant.';
    if (err instanceof Anthropic.AuthenticationError) message = 'Clé API du scout IA invalide : l\'admin doit la vérifier.';
    else if (err instanceof Anthropic.PermissionDeniedError) message = 'La clé API du scout IA n\'a pas accès à ce modèle.';
    else if (err instanceof Anthropic.RateLimitError) message = 'Le scout IA est très sollicité. Réessaie dans une minute.';
    else if (err instanceof Anthropic.APIError) console.warn('[coach] erreur API', err.status, err.message);
    else console.warn('[coach]', err && err.message);
    send({ type: 'error', message });
  }
}

// Mode démo/test (COACH_MOCK=1) : réponse factice, sans appel à l'API
async function mock(send) {
  const text = '**Réponse de démonstration** — le scout IA n\'est pas branché sur cette instance. Ajoute une clé API pour obtenir de vraies analyses.';
  for (const part of text.match(/.{1,24}/gs)) { send({ type: 'text', text: part }); await new Promise((r) => setTimeout(r, 15)); }
  send({ type: 'done' });
}

// --- La Gazette de la clique : le journal de la journée d'une clique ------
const GAZETTE = `Tu es le rédacteur en chef de « La Gazette de la clique », le mini-journal satirique d'une clique de pronostics entre amis sur la Ligue 1.
On te donne le bilan chiffré d'une journée pour une clique : classement de la journée, classement général, pronos marquants, malus, et le score du Coach (l'algorithme de l'app).
Écris le journal de cette journée : un gros titre qui claque, puis trois ou quatre brèves courtes (le héros de la journée, la dégringolade, le coup fumant ou le malus qui fait mal, le duel avec le Coach), et une phrase de conclusion qui donne rendez-vous à la prochaine journée.
Le ton est celui du chambrage entre potes : drôle, taquin, jamais méchant ni humiliant, sans vulgarité, sans allusion à la vie privée des joueurs. Tu ne te moques que des pronos. Appuie-toi uniquement sur les chiffres fournis, n'invente aucun fait de match.
Format : texte brut pour mobile, 120 à 180 mots, le gros titre sur la première ligne, une ligne vide entre les brèves, quelques émojis au plus.`;

const pressing = new Map(); // une seule rédaction à la fois par clique et par journée
async function gazette(user, leagueId, matchday, { allow } = {}) {
  const leagues = require('./leagues');
  const board = require('./board');
  const lg = leagues.mustBeMember(leagueId, user.id);
  const done = get('SELECT text FROM gazettes WHERE league_id = ? AND matchday = ?', lg.id, matchday);
  if (done) return { text: done.text };
  if (!enabled()) game.fail(503, 'La Gazette a besoin du scout IA, qui n\'est pas encore activé.');
  const r = board.recap(user, matchday, lg.id);
  if (!r.complete) game.fail(400, 'La Gazette paraît une fois la journée terminée.');
  const last = get('SELECT MAX(kickoff) AS k FROM matches WHERE matchday = ?', matchday);
  if (last && last.k && lg.created_at && last.k < lg.created_at) game.fail(400, 'La clique n\'existait pas encore à cette journée.');
  const key = `${lg.id}:${matchday}`;
  if (pressing.has(key)) return pressing.get(key);
  if (allow && !allow()) game.fail(429, 'La Gazette a déjà beaucoup tourné aujourd\'hui. Reviens demain.');
  const job = write().finally(() => pressing.delete(key));
  pressing.set(key, job);
  return job;
  async function write() {
  const cfg = getConfig();
  const ids = r.league.day.map((x) => x.userId);
  const names = new Map(r.league.day.map((x) => [x.userId, x.name]));
  const notable = require('./db').allIn(
    `SELECT p.user_id, p.home, p.away, p.bonus, p.malus, p.pts, p.kind, p.hit, h.name AS hn, a.name AS an, m.home_score AS hs, m.away_score AS s2
     FROM predictions p JOIN matches m ON m.id = p.match_id JOIN teams h ON h.id = m.home_id JOIN teams a ON a.id = m.away_id
     WHERE p.user_id IN (??) AND m.matchday = ? AND m.status = 'finished'`, ids, matchday)
    .filter((p) => p.kind === 'exact' || p.kind === 'upset' || p.hit || (p.bonus && p.pts === 0) || Math.abs(p.home - p.hs) + Math.abs(p.away - p.s2) >= 5)
    .slice(0, 14)
    .map((p) => `${names.get(p.user_id)} avait mis ${p.home}-${p.away} pour ${p.hn} ${p.hs}-${p.s2} ${p.an} : ${p.pts} pt${p.bonus ? ', bonus ×2 posé' : ''}${p.hit ? `, MALUS réussi (−${cfg.malusPenalty} pour les autres)` : p.malus ? ', malus raté' : ''}`);
  const data = [
    `Clique : ${lg.name} · Journée ${matchday}`,
    `Classement de la journée : ${r.league.day.map((x) => `${x.rank}. ${x.name} ${x.total} pts`).join(' ; ')}`,
    `Classement général après la journée : ${r.league.general.map((x) => `${x.rank}. ${x.name} ${x.total} pts${x.move ? ` (${x.move > 0 ? '+' : ''}${x.move} place${Math.abs(x.move) > 1 ? 's' : ''})` : ''}`).join(' ; ')}`,
    r.coach ? `Le Coach (l'algorithme) a marqué ${r.coach.total} pts sur cette journée.` : '',
    (() => { const fans = board.membersOf(lg.id).filter((u) => u.favTeam).map((u) => { const p = require('./clubs').packOf(u.favTeam); const t = get('SELECT name FROM teams WHERE id = ?', u.favTeam); return `${u.username} supporte ${t ? t.name : '?'}${p ? ` (${p.fans})` : ''}`; }); return fans.length ? `Clubs de cœur : ${fans.join(' ; ')}.` : ''; })(),
    lg.prize ? `À gagner en fin de saison : ${lg.prize}.` : '', lg.forfeit ? `Gage du dernier : ${lg.forfeit}.` : '',
    notable.length ? `Pronos marquants :\n- ${notable.join('\n- ')}` : '',
    (() => { const d = require('./duels').compute(lg).rounds.find((x) => x.n === matchday); return d ? `Duels de la journée (championnat de la clique) : ${d.pairs.map((p) => `${p.a.name} ${p.a.score}-${p.b.score} ${p.b.name}`).join(' ; ')}` : ''; })(),
    (() => { const w = require('./wagers').linesFor(lg.id, matchday); return w.length ? `Paris de potes réglés :\n- ${w.join('\n- ')}` : ''; })(),
  ].filter(Boolean).join('\n');
  let text;
  if (process.env.COACH_MOCK) {
    text = `ÉDITION DE DÉMONSTRATION\n\nLa Gazette s'écrit avec le scout IA : branche une clé API pour lire le vrai journal de « ${lg.name} » après chaque journée.`;
  } else {
    const params = { model: MODEL, max_tokens: 4000, output_config: { effort: 'low' }, system: GAZETTE, messages: [{ role: 'user', content: data }] };
    if (FALLBACKS) { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
    const final = await getClient().beta.messages.stream(params).finalMessage();
    if (final.stop_reason === 'refusal') game.fail(502, 'La Gazette n\'a pas pu être rédigée cette fois. Réessaie.');
    text = final.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    if (!text) game.fail(502, 'La Gazette n\'a pas pu être rédigée cette fois. Réessaie.');
  }
  run('INSERT OR IGNORE INTO gazettes(league_id, matchday, text, created_at) VALUES(?,?,?,?)', lg.id, matchday, text.slice(0, 4000), new Date(now()).toISOString());
  return { text: get('SELECT text FROM gazettes WHERE league_id = ? AND matchday = ?', lg.id, matchday).text };
  }
}

module.exports = { ask, status, enabled, gazette, SYSTEM, sanitizeHistory };
