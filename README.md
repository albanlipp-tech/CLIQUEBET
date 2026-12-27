# Cliquebet

**Ça se joue entre nous.** Une app de pronostics Ligue 1 pour ta clique : on pronostique chaque journée, on se parie des bières, on se chambre, et le classement tranche. Zéro argent dans l'app.

Application web installable (PWA) : elle s'ouvre dans le navigateur et s'ajoute à l'écran d'accueil de l'iPhone ou d'Android comme une app.

## Ce que fait l'app

- **Pronos journée par journée**, toutes les journées visibles jusqu'à la fin de saison. Modifiables jusqu'au coup d'envoi, verrouillés ensuite.
- **Barème** : 1 pt bon vainqueur, 2 pts bon écart, 3 pts score exact, 5 pts score exact contre la cote. Tout est réglable dans l'admin.
- **Saisie au clavier** : deux cases par match, le curseur avance tout seul d'un match à l'autre.
- **Probabilité de chaque score**, affichée pendant la saisie : cotes des bookmakers, modèle de l'app et 10 312 matchs de Ligue 1 depuis 1993 (données [football-datasets](https://github.com/datasets/football-datasets), domaine public ; `scripts/build-score-history.js` les met à jour).
- **Secret jusqu'au coup d'envoi**, puis les pronos de toute la clique s'affichent en direct.
- **Jokers** : bonus ×2 (2 par journée), malus (−3 aux autres si tu as le score exact), 2 espionnages par saison.
- **Cliques** privées avec code et lien d'invitation, et un **classement général** de tous les joueurs.
- **Championnat de la clique** : un duel contre un pote à chaque journée (victoire 3 pts, nul 1).
- **Paris de potes** : « je te parie une bière » sur un match ou une journée. L'**ardoise** retient qui doit quoi à qui.
- **Club de cœur** : +2 sur le score exact de ton club, et un **derby** quand deux clubs de cœur de la clique s'affrontent.
- **Paris de saison** : podium, relégués, meilleur buteur, meilleur passeur, flop et surprise.
- **Aide à la décision** : cotes, probabilités, forme, domicile/extérieur, résultats contre le haut et le bas de tableau, xG estimé, scores les plus probables.
- **Scout** : l'onglet Ligue 1 (ton club de cœur ou le championnat, palettes tactiques des 18 clubs, chiffres de la saison) et son **Scout IA** spécialiste de la Ligue 1, **Le Coach** (un joueur fantôme à battre) et **La Gazette** (le journal de ta clique après chaque journée).
- **Direct** : score, buteurs, cartons, changements, compositions, stade, diffuseur, résumé vidéo officiel lu dans l'app quand il est en ligne.
- **Notifications** réglables une par une : rappel 2 h avant, évolution du score, points en fin de match, bilan de journée, vie de la clique.
- **Cagnotte suivie** (qui a payé, souhait de lot) avec lien vers une cagnotte externe.
- **Paris osés récompensés** : prime d'audace quand tu annonces un résultat à grosse cote, prime « score fou » sur un score exact à 5 buts ou plus.
- **Coaching de mi-temps** : une fois par journée, tu changes un prono pendant la pause (le score exact est alors plafonné à 3 pts).
- **Mode supporter** : l'app prend les couleurs de ton club de cœur et parle son parler local (lexique consultable dans le profil). À activer dans le profil.
- **Écran de match en direct** : fil du match, momentum aux couleurs des deux clubs, stats, compositions, changements, cartons, météo au coup d'envoi, logo du diffuseur.
- **Je regarde le match** : pointage télé / stade / bar visible par la clique.
- **Synchro télé anti-spoiler** : tu indiques la minute et la seconde de ta télé, l'app retarde score, fil et notifications pour toi seul (jusqu'à 15 min).
- **Statut et médailles** : 24 médailles à paliers (bronze, argent, or, platine) et 6 statuts, de Recrue à Légende de la clique.
- **Ma journée en chiffres** : titre du week-end, stats détaillées et carte à partager en story après chaque journée.
- **Joueurs de Ligue 1** : annuaire, fiche « scout » qui évolue match après match, état de forme des équipes (blessés, suspendus, absents), portraits des joueurs sous licence libre avec crédit de l'auteur.
- **Apparence** : sombre, claire ou automatique, au choix dans le profil.
- **Photo de profil**, visible uniquement par ta clique.

## Lancer en local

Il faut Node.js 22.13 ou plus récent.

```bash
npm install
npm start            # http://localhost:3000
```

Le premier compte créé devient administrateur. Au démarrage, l'app récupère le calendrier, les résultats et les cotes de la Ligue 1.

Pour voir l'app remplie (39 joueurs, 2 cliques, 14 journées jouées, connexion `Max` / `cliquebet`) :

```bash
DATA_DIR=./data-demo npm run seed:demo
DATA_DIR=./data-demo SYNC=off COACH_MOCK=1 npm start
```

## Mettre en ligne

L'app a besoin d'un serveur **toujours allumé** avec un **disque persistant** (la base est un fichier SQLite). Un hébergement « serverless » ne convient pas.

Quatre chemins sont prêts dans le dépôt. Dans tous les cas le site doit être servi en **HTTPS** (obligatoire pour les notifications et l'installation sur l'écran d'accueil).

**1. Render (le plus simple)** — `render.yaml` décrit tout : pousse le code sur GitHub, puis sur render.com « New » → « Blueprint » → choisis le dépôt. Render crée le service, le disque persistant et te demande les valeurs à renseigner (`PUBLIC_URL`, `ADMIN_USERS`). Offre payante la moins chère requise : le disque persistant n'existe pas sur l'offre gratuite.

**2. Fly.io** — `fly.toml` est prêt (région Paris). Les quatre commandes sont en tête du fichier.

**3. Ton propre serveur (VPS)** — `docker-compose.yml` lance l'app et Caddy, qui obtient le certificat HTTPS tout seul :

```bash
cp .env.example .env          # puis remplis-le
DOMAIN=ton-domaine.fr docker compose up -d --build
```

Ou à la main :

```bash
docker build -t cliquebet .
docker run -d -p 8080:8080 -v cliquebet-data:/data --env-file .env cliquebet
```

L'image démarre sous un utilisateur sans droits root, prépare elle-même le dossier de données et expose `/healthz` pour la surveillance.

**4. Sur un NAS (UGREEN, Synology, QNAP…)** — l'app tourne chez toi, sans abonnement. Le fichier `docker-compose.nas.yml` lance Cliquebet et un tunnel Cloudflare : aucun port à ouvrir sur la box, HTTPS automatique. Il te faut l'application Docker du NAS et un nom de domaine géré chez Cloudflare (offre gratuite).

1. **Cloudflare** : dans le tableau de bord, Zero Trust → Réseaux → Tunnels → créer un tunnel de type « Cloudflared ». Copie le jeton affiché (la longue chaîne après `--token`). Dans l'onglet « Nom d'hôte public » du tunnel, ajoute par exemple `cliquebet.ton-domaine.fr`, type `HTTP`, URL `app:8080`.
2. **NAS** : ouvre Docker → Projet → Créer. Donne un nom (`cliquebet`), choisis un dossier (par exemple `docker/cliquebet`), colle le contenu de `docker-compose.nas.yml` et remplace les trois valeurs marquées « À REMPLIR » : `PUBLIC_URL`, `ADMIN_USERS`, `TUNNEL_TOKEN`.
3. **Lance le projet.** Le NAS télécharge l'image `ghcr.io/albanlipp-tech/cliquebet` et démarre les deux conteneurs. L'app répond sur `http://adresse-du-nas:8088` (réseau local) et sur ton adresse publique en HTTPS.
4. **Crée ton compte en premier**, avec le pseudo indiqué dans `ADMIN_USERS`, puis invite ta clique.

Les données (base, photos de profil, écussons) sont dans le sous-dossier `data` du projet : inclus-le dans les sauvegardes du NAS. Pour mettre à jour l'app, retélécharge l'image `latest` et redéploie le projet. Le NAS doit rester allumé les soirs de match : s'il dort, il n'y a ni scores ni notifications.

Sans nom de domaine, deux autres voies : rediriger les ports 80 et 443 de la box vers le NAS et utiliser `docker-compose.yml` (Caddy), ou Tailscale Funnel.

L'image est construite et publiée par GitHub à chaque mise à jour de la branche `main` (`.github/workflows/image.yml`).

### Avant d'ouvrir aux joueurs

1. Renseigne `ADMIN_USERS` avec ton pseudo **avant** la première visite, puis crée ce compte en premier. Sans ce réglage, le premier inscrit devient administrateur.
2. Les clés de notifications sont créées au premier démarrage et gardées dans la base : rien à faire. Tu peux aussi imposer les tiennes (`VAPID_*`, générées avec `npx web-push generate-vapid-keys`) ; les changer désabonne tout le monde.
3. Renseigne `PUBLIC_URL` avec l'adresse finale : elle sert aux liens d'invitation et aux aperçus de partage.
4. Planifie une sauvegarde du disque (voir plus bas).
5. Ouvre l'app sur ton téléphone, ajoute-la à l'écran d'accueil, active les notifications et fais un prono de test.

| Variable | Rôle |
|---|---|
| `PUBLIC_URL` | Adresse publique, utilisée dans les invitations et les notifications |
| `DATA_DIR` | Dossier de la base (disque persistant) |
| `ADMIN_USERS` | Pseudos administrateurs, séparés par des virgules |
| `WEB_CONCURRENCY` | Nombre de processus web |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Facultatif : tes propres clés de notifications push (`npx web-push generate-vapid-keys`). À défaut, l'app crée les siennes au premier démarrage et les garde dans la base |
| `ANTHROPIC_API_KEY` | Active le scout IA et la Gazette. À saisir dans les secrets de l'hébergeur, jamais dans le code |
| `COACH_MODEL` | Modèle du coach (par défaut `claude-opus-5-6`) |
| `COACH_DAILY_MAX`, `GAZETTE_PER_USER`, `GAZETTE_DAILY_MAX` | Plafonds d'usage de l'IA |
| `TRUST_PROXY` | `1` derrière un répartiteur ou un proxy HTTPS (Render, Fly, Caddy) pour lire la vraie adresse du visiteur |
| `WEATHER` | `off` coupe la météo ; `open-meteo` ou `met-no` force un service (par défaut : Open-Meteo, puis MET Norway en secours) |
| `TEAM_LOGOS`, `TV_LOGOS` | `off` remplace les écussons des clubs ou les logos des diffuseurs par des pastilles et du texte |
| `PLAYER_PHOTOS` | Photos des joueurs : `wikimedia` (par défaut, photos sous licence libre de Wikimedia Commons), `all` (ajoute les portraits du flux de données, non libres), `off` (aucune photo) |
| `MARKET_VALUES` | `transfermarkt` active les valeurs marchandes et les blessures depuis Transfermarkt (**coupé par défaut**, voir Données) |
| `DETAILS`, `HIGHLIGHTS`, `SYNC`, `PUSH` | `off` coupe respectivement le détail des matchs, les résumés vidéo, la synchronisation des scores, les notifications |

Sauvegarde : copie régulière du dossier `DATA_DIR`, qui contient la base, les photos de profil (`avatars/`) et les écussons (par exemple `sqlite3 cliquebet.db ".backup sauvegarde.db"`).

### Notifications sur iPhone

iOS n'envoie des notifications web qu'aux apps **ajoutées à l'écran d'accueil** (Partager → Sur l'écran d'accueil), à partir d'iOS 16.4. L'app l'explique au joueur au moment d'activer les notifications.

### Scout IA

Sans clé, l'app fonctionne normalement : le coach et la Gazette sont simplement désactivés. Avec une clé, le coach répond à partir des statistiques de l'app et d'une recherche web (blessés, suspendus, compositions probables). Il est limité à 15 questions par joueur et par jour. Le modèle par défaut demande une conservation des données de 30 jours côté Anthropic.

## Widget iPhone

`widget/cliquebet-widget.js` est un script pour l'app gratuite Scriptable : prochains matchs, compte à rebours, état des pronos, et un appui ouvre le prono express. La clé se génère dans l'app (Moi → Widget iPhone). iOS ne permet pas à une app web de fournir un widget natif avec saisie directe du score : il faudrait une app publiée sur l'App Store.

## Administration

Menu Moi → Administration : corriger un score ou un horaire, modifier le diffuseur, régler le barème, les jokers et les primes d'audace (les modifier recalcule les matchs déjà joués), saisir blessés et suspendus, réinitialiser le mot de passe d'un joueur, clôturer la saison (classement final, buteurs, passeurs) pour attribuer les paris de saison.

## Données

Calendrier, scores, événements de match, compositions et cotes viennent du flux public d'ESPN (aucune clé). À savoir :

- les cotes ne sont publiées que pour la journée à venir ;
- le xG est **estimé** par l'app à partir des tirs et tirs cadrés, ce n'est pas un xG officiel ;
- le diffuseur est renseigné par défaut (Ligue 1+) et se corrige match par match dans l'admin ;
- le **momentum** et les **notes des joueurs** sont des estimations de l'app, calculées à partir des événements du match ;
- la **météo** vient d'Open-Meteo (secours : MET Norway). Seules les coordonnées du stade sont envoyées. Les prévisions n'existent qu'à partir d'une quinzaine de jours avant le match ;
- la **synchro télé** s'appuie sur l'horodatage des événements du flux : la précision est de l'ordre de quelques secondes. Le classement en direct n'est pas retardé, et les notifications retardées en attente sont perdues si le serveur redémarre pendant un match ;
- les **valeurs marchandes** et l'**infirmerie** peuvent venir de Transfermarkt, dont les conditions d'utilisation n'autorisent pas la collecte automatisée : la source est coupée par défaut. À défaut, l'admin saisit blessés et suspendus à la main, et l'app déduit les suspensions probables des cartons ;
- les **photos des joueurs** viennent de Wikimedia Commons : des photos sous licence libre (CC BY, CC BY-SA, CC0…), téléchargées une fois puis servies depuis ton serveur. Un joueur est reconnu par sa date de naissance **et** son nom ; dans le doute, il garde ses initiales. L'app prend la photo la plus récente dont le titre désigne ce joueur et lui seul. Pour les autres (vues de match, photos de groupe), l'administrateur choisit et recadre depuis *Scout > Joueurs > roue dentée > Voir et choisir*. L'auteur et la licence s'affichent sur la fiche du joueur et sur la page « Crédits photos » (c'est une obligation de ces licences). Tous les joueurs n'ont pas de photo libre : l'admin peut en ajouter une à la main, à condition d'en avoir le droit — les photos d'agences et des sites officiels sont protégées ;
- les **écussons des clubs**, les **logos des diffuseurs** et les références de culture club sont la propriété de leurs titulaires : sans souci pour un jeu privé entre amis, mais un lancement public ou commercial demande leur accord (ou `TEAM_LOGOS=off`, `TV_LOGOS=off` et le mode supporter coupé) ;
- le **parler local** de chaque club a été rédigé avec soin mais gagnerait à être relu par de vrais supporters ;
- ce flux n'a pas de contrat de service : pour un lancement à grande échelle, prévois un fournisseur de données sous licence (le code d'accès est isolé dans `server/provider-espn.js`).

## Tests et montée en charge

```bash
npm test                                   # règles du jeu, secret des pronos, cliques, paris de potes, synchro télé, médailles…
DATA_DIR=/tmp/lt node scripts/loadtest.js seed    # crée 500 000 comptes et 12 millions de pronos
DATA_DIR=/tmp/lt PORT=4900 WEB_CONCURRENCY=3 SYNC=off PUSH=off npm start
DATA_DIR=/tmp/lt node scripts/loadtest.js http    # trafic simulé
```

Mesuré sur une machine 4 cœurs avec 500 000 comptes et 12,1 millions de pronos : 461 000 requêtes en 150 s (environ 3 000 par seconde, 3 processus web), aucune erreur, 99 % des réponses sous 160 ms ; calcul des points de 9 millions de pronos en 2 min 30 par lots, sans bloquer le service plus d'environ 1 s ; base de 1,2 Go.

Ces mesures datent d'avant les dernières fonctionnalités (synchro télé, médailles, joueurs) : refais le test avant un lancement à grande échelle.

Limite connue : tout tient sur un seul serveur (SQLite). C'est dimensionné pour 500 000 comptes ; au-delà, ou pour une haute disponibilité sur plusieurs serveurs, il faudra passer la base sur PostgreSQL.

## Cadre légal

Cliquebet est un jeu gratuit entre amis : **aucune mise, aucun gain d'argent, aucun flux financier dans l'app**. Les paris de potes sont des paris d'honneur (une bière, un repas, une corvée). La cagnotte est un simple suivi qui renvoie vers un service externe. Si tu veux un jour faire transiter de l'argent ou doter le jeu de lots payés par un tiers, fais valider le montage par un juriste (réglementation française des jeux d'argent, ANJ).

## Organisation du code

```
server/    API et moteur de jeu (Express + SQLite intégré à Node)
public/    l'app (modules JavaScript sans étape de build, CSS, polices, icônes)
scripts/   données de démo, test de charge
test/      tests automatisés
widget/    script du widget iPhone
brand/     kit de marque : logos SVG, guide de marque (PDF + HTML)
```

Police Archivo sous licence SIL Open Font License (`public/fonts/LICENSE-archivo.txt`). L'identité « Soir de match » est décrite dans `brand/README.md`.
