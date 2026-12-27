'use strict';
const express = require('express');
const path = require('path');
const auth = require('./auth');
const routes = require('./routes');
const sync = require('./sync');
const notify = require('./notify');
const logos = require('./logos');

const app = express();
// Nombre de proxys de confiance devant l'app (1 chez Render, Railway, Fly ; 2 avec un CDN en plus).
// Une valeur fausse fausse l'adresse des joueurs, donc les limites anti-abus.
app.set('trust proxy', process.env.TRUST_PROXY === undefined ? 1 : /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://i.ytimg.com; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  next();
});
// Sonde de l'hébergeur : le serveur répond et la base aussi
app.get('/healthz', (req, res) => { try { require('./db').get('SELECT 1 AS ok'); res.set('Cache-Control', 'no-store').json({ ok: true }); } catch (e) { res.status(503).json({ ok: false }); } });
app.use(express.json({ limit: '200kb' }));
app.use('/api', auth.loadUser, routes);

const PUBLIC = path.join(__dirname, '..', 'public');
// Le code de l'app est aussi servi sous une adresse propre à chaque version (/v/<empreinte>/js/app.js).
// Un cache intermédiaire (Cloudflare garde les .js et .css 4 h) ne peut donc jamais mélanger deux versions.
const VERSION = (() => {
  const fs = require('fs'), hash = require('crypto').createHash('sha256');
  for (const dir of ['css', 'js']) for (const f of fs.readdirSync(path.join(PUBLIC, dir)).sort()) hash.update(f).update(fs.readFileSync(path.join(PUBLIC, dir, f)));
  return hash.digest('hex').slice(0, 12);
})();
for (const dir of ['css', 'js']) app.use(`/v/${VERSION}/${dir}`, express.static(path.join(PUBLIC, dir), { index: false, maxAge: '365d', immutable: true }));
app.use('/v', (req, res) => res.set('Cache-Control', 'no-store').status(404).end());
// Page de présentation, ouverte à tous même quand un contrôle d'accès (Cloudflare Access) protège le reste.
// Elle est autonome : tout ce qu'elle charge vit sous /bienvenue, et elle ne lit ni la session ni la base.
const LOGO = require('fs').readFileSync(path.join(__dirname, 'bienvenue-logo.svg'), 'utf8').replace('<svg', '<svg class="logo"');
const WELCOME = require('fs').readFileSync(path.join(__dirname, 'bienvenue.html'), 'utf8').replace('<!--LOGO-->', LOGO);
app.get('/bienvenue', (req, res) => {
  const origin = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  // Le code d'invitation suit jusqu'à l'app, sans être vérifié ni affiché ici
  const { invite, by } = req.query;
  const ok = typeof invite === 'string' && /^[\w-]{1,16}$/.test(invite);
  const enter = ok ? `/?invite=${invite}${typeof by === 'string' && /^\d{1,12}$/.test(by) ? `&amp;by=${by}` : ''}` : '/';
  const og = [['og:type', 'website'], ['og:site_name', 'Cliquebet'], ['og:locale', 'fr_FR'], ['og:title', 'Cliquebet : ça se joue entre nous'], ['og:description', 'Les pronos de Ligue 1 entre potes. Gratuit, sans argent, sur invitation.'], ['og:image', `${origin}/bienvenue/apercu.jpg?v=3`], ['og:image:width', '1200'], ['og:image:height', '630']]
    .map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`).join('\n') + '\n<meta name="twitter:card" content="summary_large_image">';
  res.set('Cache-Control', 'no-cache').type('html').send(WELCOME.replace('<!--OG-->', () => og).replaceAll('<!--ENTRER-->', () => enter));
});
app.use('/bienvenue', express.static(path.join(PUBLIC, 'bienvenue'), { index: false, redirect: false, maxAge: '1d' }), (req, res) => res.status(404).end());
app.use(express.static(PUBLIC, {
  index: false,
  setHeaders(res, file) {
    // Le code de l'app est toujours revalidé (mises à jour immédiates) ; polices et icônes restent en cache
    if (/\.(woff2|png|svg|ico)$/.test(file)) res.set('Cache-Control', 'public, max-age=604800');
    else res.set('Cache-Control', 'no-cache');
  },
}));
// Écussons des clubs (enregistrés dans le dossier de données)
app.use('/logos', express.static(logos.DIR, { maxAge: '30d', immutable: true, index: false }), (req, res) => res.status(404).end());
// Photos des joueurs de Ligue 1 (enregistrées dans le dossier de données) : jamais interprétées autrement que comme une image
app.use('/player-photos', express.static(require('./player-photos').DIR, { maxAge: '30d', immutable: true, index: false, setHeaders: (res, file) => res.set({ 'Content-Type': /\.png$/.test(file) ? 'image/png' : 'image/jpeg', 'Content-Security-Policy': "default-src 'none'", 'X-Content-Type-Options': 'nosniff' }) }), (req, res) => res.status(404).end());
// Photos de profil : adresse à jeton, donc mise en cache longue ; jamais interprétées autrement que comme une image
app.use('/avatars', express.static(require('./photos').DIR, { maxAge: '365d', immutable: true, index: false, setHeaders: (res) => res.set({ 'Content-Type': 'image/jpeg', 'Content-Security-Policy': "default-src 'none'" }) }), (req, res) => res.status(404).end());
// La page de l'app. Les balises d'aperçu (WhatsApp, iMessage, réseaux) sont écrites ici :
// un lien d'invitation affiche le nom de la clique et de celui qui invite, pas un titre générique.
const fs = require('fs');
const leagues = require('./leagues');
const PAGE = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace(/"\/(css|js)\/(app|theme)\./g, `"/v/${VERSION}/$1/$2.`);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TITLE = 'Cliquebet — les pronos Ligue 1 de ta clique';
const DESC = 'Pronostique la Ligue 1 avec ta clique, parie une bière avec tes potes et grimpe au classement. Sans argent, avec beaucoup de mauvaise foi.';
function page(req) {
  const origin = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  let title = TITLE, desc = DESC;
  const code = typeof req.query.invite === 'string' ? req.query.invite.slice(0, 16) : '';
  if (code) {
    let p = null;
    try { p = leagues.invitePreview(code, Number(req.query.by) || null); } catch { /* aperçu générique */ }
    if (p) {
      title = `${p.inviter ? `${p.inviter} te défie` : 'Ta clique t\'attend'} sur Cliquebet`;
      desc = `Pronos Ligue 1 entre potes · ${p.name} · ${p.size} joueur${p.size > 1 ? 's' : ''}${p.prize ? ` · À gagner : ${p.prize}` : ''}. Zéro argent.`;
    }
  }
  const og = [['og:type', 'website'], ['og:site_name', 'Cliquebet'], ['og:locale', 'fr_FR'], ['og:title', title], ['og:description', desc], ['og:image', `${origin}/icons/og.png?v=3`], ['og:image:width', '1200'], ['og:image:height', '630']]
    .map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`).join('\n') + '\n<meta name="twitter:card" content="summary_large_image">';
  return PAGE.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`).replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">\n${og}`);
}
app.get('*', (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(page(req)));

// Corps de requête illisible ou trop gros : réponse propre plutôt qu'une page d'erreur
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(err.status === 413 ? 413 : 400).json({ error: 'Requête invalide.' });
});

if (require.main === module) {
  // Une promesse rejetée sans gestionnaire ne doit jamais arrêter le serveur en plein match
  process.on('unhandledRejection', (e) => console.error('[rejet non géré]', e));
  const cluster = require('node:cluster');
  const port = Number(process.env.PORT) || 3000;
  const workers = Math.max(1, Number(process.env.WEB_CONCURRENCY) || 1);
  if (workers > 1 && cluster.isPrimary) {
    // Plusieurs processus web se partagent les requêtes ; celui-ci garde les tâches de fond
    // (synchronisation des matchs, calcul des points, notifications) pour ne jamais ralentir les joueurs.
    notify.initPush();
    for (let i = 0; i < workers; i++) cluster.fork();
    // Relance avec un délai croissant : un processus qui meurt au démarrage ne part pas en boucle
    let crashes = 0;
    setInterval(() => { crashes = Math.max(0, crashes - 1); }, 60e3).unref();
    cluster.on('exit', (w, code) => { crashes++; const wait = Math.min(30e3, 500 * 2 ** Math.min(crashes, 6)); console.warn(`[cluster] processus web ${w.process.pid} arrêté (${code}), relance dans ${wait} ms`); setTimeout(() => cluster.fork(), wait); });
    console.log(`Cliquebet prêt sur http://localhost:${port} (${workers} processus web)`);
    sync.start();
  } else {
    if (workers === 1) notify.initPush();
    app.listen(port, () => {
      if (workers === 1) { console.log(`Cliquebet prêt sur http://localhost:${port}`); sync.start(); }
    });
  }
}

module.exports = app;
