// Cliquebet — widget iPhone (app gratuite « Scriptable »)
// ---------------------------------------------------------------------------
// Affiche tes prochains matchs de Ligue 1, le temps restant avant le coup d'envoi
// et l'état de tes pronos. Un appui ouvre le prono express de l'app.
//
// Installation (2 minutes) :
//   1. Installe « Scriptable » depuis l'App Store.
//   2. Dans Scriptable : « + », colle tout ce fichier, nomme le script « Cliquebet ».
//   3. Renseigne SITE et CLE ci-dessous (la clé se génère dans l'app :
//      Moi → Widget iPhone → Générer ma clé de widget).
//   4. Écran d'accueil : appui long → « + » → Scriptable → choisis une taille,
//      puis appui long sur le widget → Modifier → Script : « Cliquebet ».
//
// La clé ne donne accès qu'à tes pronos, jamais à ton mot de passe.
// Tu peux la révoquer à tout moment depuis l'app.
// ---------------------------------------------------------------------------

const SITE = 'https://ton-site-cliquebet.example'; // l'adresse de ton Cliquebet, sans « / » à la fin
const CLE = 'colle-ta-cle-ici';

// --- Couleurs de la marque ---------------------------------------------------
const NUIT = new Color('#0B0C0E');
const CARTE = new Color('#1F2226');
const TEXTE = new Color('#F1F0EC');
const GRIS = new Color('#A0A3A9');
const FUMIGENE = new Color('#FF4A12');
const CORAIL = new Color('#FF4D74');

const taille = config.widgetFamily || 'medium';
const combien = taille === 'small' ? 1 : taille === 'medium' ? 3 : 6;

async function charger() {
  const req = new Request(`${SITE}/api/widget/next`);
  req.headers = { Authorization: `Bearer ${CLE}` };
  req.timeoutInterval = 10;
  const data = await req.loadJSON();
  if (!data || !Array.isArray(data.matches)) throw new Error((data && data.error) || 'Réponse inattendue');
  return data;
}

function texte(pile, contenu, { taille = 13, gras = false, couleur = TEXTE, lignes = 1 } = {}) {
  const t = pile.addText(String(contenu));
  t.font = gras ? Font.boldSystemFont(taille) : Font.systemFont(taille);
  t.textColor = couleur;
  t.lineLimit = lignes;
  t.minimumScaleFactor = 0.7;
  return t;
}

function entete(w, data) {
  const ligne = w.addStack();
  ligne.centerAlignContent();
  const nom = texte(ligne, 'CLIQUEBET', { taille: 13, gras: true });
  nom.font = new Font('AvenirNextCondensed-Heavy', 16);
  ligne.addSpacer();
  if (data && data.rank) texte(ligne, `${data.rank}${data.rank === 1 ? 'er' : 'e'} · ${data.points} pts`, { taille: 11, couleur: GRIS });
}

function heure(iso) {
  const d = new Date(iso);
  const f = new DateFormatter();
  f.locale = 'fr_FR';
  f.dateFormat = "EEE d MMM · HH'h'mm";
  return f.string(d);
}

function ligneMatch(w, m, grand) {
  const fait = !!m.prediction;
  const bloc = w.addStack();
  bloc.layoutVertically();
  bloc.backgroundColor = CARTE;
  bloc.cornerRadius = 12;
  bloc.setPadding(grand ? 10 : 7, 10, grand ? 10 : 7, 10);

  const haut = bloc.addStack();
  haut.centerAlignContent();
  texte(haut, `${m.home.abbr} – ${m.away.abbr}`, { taille: grand ? 20 : 14, gras: true });
  haut.addSpacer();
  if (fait) texte(haut, `${m.prediction.home}-${m.prediction.away}${m.prediction.bonus ? ' ×2' : ''}${m.prediction.malus ? ' 💣' : ''}`, { taille: grand ? 20 : 14, gras: true, couleur: FUMIGENE });
  else texte(haut, 'À pronostiquer', { taille: grand ? 13 : 11, gras: true, couleur: CORAIL });

  const bas = bloc.addStack();
  bas.centerAlignContent();
  texte(bas, heure(m.kickoff), { taille: 10, couleur: GRIS });
  bas.addSpacer();
  // Compte à rebours vivant : iOS le met à jour sans recharger le widget
  const reste = bas.addDate(new Date(m.kickoff));
  reste.applyRelativeStyle();
  reste.font = Font.mediumSystemFont(10);
  reste.textColor = fait ? GRIS : CORAIL;
  reste.rightAlignText();
}

async function construire() {
  const w = new ListWidget();
  w.backgroundColor = NUIT;
  w.setPadding(12, 12, 12, 12);
  w.url = `${SITE}/#/express`;

  let data;
  try {
    data = await charger();
  } catch (e) {
    entete(w, null);
    w.addSpacer();
    texte(w, 'Widget à régler', { taille: 14, gras: true });
    texte(w, 'Vérifie SITE et CLE en haut du script.', { taille: 11, couleur: GRIS, lignes: 3 });
    w.addSpacer();
    return w;
  }

  entete(w, data);
  w.addSpacer(8);
  const matchs = data.matches.slice(0, combien);
  if (!matchs.length) {
    w.addSpacer();
    texte(w, 'Aucun match à venir', { taille: 14, gras: true });
    texte(w, 'Reviens à la prochaine journée.', { taille: 11, couleur: GRIS });
    w.addSpacer();
    return w;
  }
  matchs.forEach((m, i) => { if (i) w.addSpacer(6); ligneMatch(w, m, taille === 'small'); });
  w.addSpacer();
  if (taille !== 'small') {
    const vides = data.matches.filter((m) => !m.prediction).length;
    texte(w, vides ? `${vides} prono${vides > 1 ? 's' : ''} à poser · touche pour jouer` : 'Tous tes pronos sont posés ✓', { taille: 10, couleur: vides ? CORAIL : GRIS });
  }
  // Rafraîchissement : plus souvent quand un coup d'envoi approche (iOS reste maître du rythme réel)
  const prochain = new Date(matchs[0].kickoff).getTime() - Date.now();
  w.refreshAfterDate = new Date(Date.now() + (prochain < 3 * 3600e3 ? 15 : 60) * 60e3);
  return w;
}

const widget = await construire();
if (config.runsInWidget) Script.setWidget(widget);
else if (taille === 'small') await widget.presentSmall();
else if (taille === 'large') await widget.presentLarge();
else await widget.presentMedium();
Script.complete();
