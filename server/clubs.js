'use strict';
// Mode supporter : la culture de chaque club de Ligue 1, pour que l'app parle la langue du joueur.
// Un seul fichier à relire et à enrichir avec de vrais supporters. Clé = identifiant du club chez le fournisseur.
//   le      : le club dans une phrase (« l'OM », « le Racing »)
//   fans    : le surnom du club et des siens
//   cry     : le cri de ralliement
//   home    : le stade tel qu'on l'appelle
//   hype    : jour de match
//   homeLine: en plus, quand le match est à domicile
//   win     : score exact sur son club
//   c1, c2  : les couleurs du club, ajustées pour rester lisibles sur fond sombre
//   p       : le parler du coin (voir PARLER plus bas), ajouté au chargement
const PACKS = {
  176: { le: 'l\'OM', fans: 'les Olympiens', cry: 'Allez l\'OM !', home: 'le Vélodrome', hype: 'Jour de match pour l\'OM. Droit au but.', homeLine: 'Le Vélodrome va gronder.', win: 'Droit au but !', c1: '#5CC8F5', c2: '#FFFFFF' },
  160: { le: 'le PSG', fans: 'les Rouge et Bleu', cry: 'Ici c\'est Paris !', home: 'le Parc', hype: 'Jour de match pour les Rouge et Bleu.', homeLine: 'Ce soir au Parc, ici c\'est Paris.', win: 'Ici c\'est Paris !', c1: '#6C9BFF', c2: '#E30613' },
  167: { le: 'l\'OL', fans: 'les Gones', cry: 'Allez les Gones !', home: 'le Groupama Stadium', hype: 'Les Gones sont de sortie.', homeLine: 'Décines attend ses Gones.', win: 'Les Gones régalent !', c1: '#FF5B5B', c2: '#2D5BE3' },
  175: { le: 'le RC Lens', fans: 'les Sang et Or', cry: 'Allez Lens !', home: 'Bollaert', hype: 'Jour de match pour les Sang et Or.', homeLine: 'Bollaert va chanter Les Corons.', win: 'Sang et Or jusqu\'au bout !', c1: '#FFD23F', c2: '#E4002B' },
  166: { le: 'le LOSC', fans: 'les Dogues', cry: 'Allez le LOSC !', home: 'Pierre-Mauroy', hype: 'Les Dogues sont lâchés.', homeLine: 'Pierre-Mauroy attend ses Dogues.', win: 'Les Dogues ont mordu !', c1: '#FF4D5E', c2: '#24348C' },
  174: { le: 'l\'ASM', fans: 'les Rouge et Blanc', cry: 'Daghe Munegu !', home: 'Louis-II', hype: 'Daghe Munegu : jour de match sur le Rocher.', homeLine: 'Louis-II sort le rouge et blanc.', win: 'Daghe Munegu !', c1: '#FF4D4D', c2: '#FFFFFF' },
  2502: { le: 'le Gym', fans: 'les Aiglons', cry: 'Issa Nissa !', home: 'l\'Allianz Riviera', hype: 'Issa Nissa : les Aiglons prennent leur envol.', homeLine: 'L\'Allianz Riviera va chanter Nissa la Bella.', win: 'Issa Nissa !', c1: '#FF4040', c2: '#4A4A4A' },
  169: { le: 'le Stade Rennais', fans: 'les Rouge et Noir', cry: 'Allez Rennes !', home: 'le Roazhon Park', hype: 'Jour de match pour les Rouge et Noir.', homeLine: 'Galette-saucisse et Roazhon Park : le programme est parfait.', win: 'Rouge et Noir, et fier de l\'être !', c1: '#FF3B3B', c2: '#3D3D3D' },
  6997: { le: 'le Stade Brestois', fans: 'les Pirates', cry: 'Allez Brest !', home: 'Francis-Le Blé', hype: 'Les Pirates partent à l\'abordage.', homeLine: 'Francis-Le Blé hisse le pavillon.', win: 'À l\'abordage !', c1: '#FF4438', c2: '#FFFFFF' },
  273: { le: 'le FC Lorient', fans: 'les Merlus', cry: 'Allez Lorient !', home: 'le Moustoir', hype: 'Les Merlus sont de sortie.', homeLine: 'Le Moustoir attend ses Merlus.', win: 'Les Merlus frétillent !', c1: '#FF8A1F', c2: '#4A4A4A' },
  180: { le: 'le Racing', fans: 'les Bleu et Blanc', cry: 'Allez Racing !', home: 'la Meinau', hype: 'Jour de match pour le Racing.', homeLine: 'La Meinau va gronder.', win: 'Allez Racing !', c1: '#4F9BFF', c2: '#FFFFFF' },
  179: { le: 'le Téfécé', fans: 'les Violets', cry: 'Allez le Téfécé !', home: 'le Stadium', hype: 'Les Violets entrent en scène.', homeLine: 'Le Stadium voit la vie en violet.', win: 'La vie en violet !', c1: '#B58CFF', c2: '#5B2A86' },
  172: { le: 'l\'AJA', fans: 'les Ajaïstes', cry: 'Allez l\'AJA !', home: 'l\'Abbé-Deschamps', hype: 'Jour de match pour l\'AJA.', homeLine: 'L\'Abbé-Deschamps est prêt.', win: 'Allez l\'AJA !', c1: '#5FB4FF', c2: '#FFFFFF' },
  7868: { le: 'le SCO', fans: 'les Scoïstes', cry: 'Allez le SCO !', home: 'Raymond-Kopa', hype: 'Jour de match pour le SCO.', homeLine: 'Raymond-Kopa est prêt.', win: 'Allez le SCO !', c1: '#F2F2F2', c2: '#6B7280' },
  3236: { le: 'le HAC', fans: 'les Ciel et Marine', cry: 'Allez le HAC !', home: 'le Stade Océane', hype: 'Le club doyen entre en piste.', homeLine: 'Le Stade Océane attend ses Ciel et Marine.', win: 'Le doyen fait la leçon !', c1: '#7FC4FF', c2: '#1F3A8A' },
  6851: { le: 'le Paris FC', fans: 'le PFC', cry: 'Allez Paris FC !', home: 'Jean-Bouin', hype: 'Jour de match pour le Paris FC.', homeLine: 'Jean-Bouin est prêt.', win: 'Allez Paris FC !', c1: '#6FA8FF', c2: '#1B2A6B' },
  2697: { le: 'Le Mans FC', fans: 'les Sang et Or', cry: 'Allez Le Mans !', home: 'Marie-Marvingt', hype: 'Au Mans, on tient la distance.', homeLine: 'Marie-Marvingt est prêt pour le départ.', win: 'Pole position !', c1: '#FFC72C', c2: '#D62B11' },
  170: { le: 'l\'ESTAC', fans: 'les Troyens', cry: 'Allez l\'ESTAC !', home: 'le Stade de l\'Aube', hype: 'Jour de match pour l\'ESTAC.', homeLine: 'Le Stade de l\'Aube est prêt.', win: 'Allez l\'ESTAC !', c1: '#4F8DFF', c2: '#FFFFFF' },
};
// Le parler du coin : le patois, l'argot ou la langue régionale que l'on entend dans les tribunes de chaque club.
// L'app s'en sert pour ses petits messages (prono enregistré, rappel, raté, pari relevé…) et l'explique dans un lexique.
//   lang   : le nom du parler            mate  : comment on s'interpelle
//   hello  : bonjour                     saved : « c'est noté »        miss  : prono raté (court)
//   great  : score exact                 fail  : journée à 0 point     hurry : il manque un prono, le match approche
//   nobody : personne ici                cheers: pari relevé, santé    bye   : au revoir
//   words  : le lexique affiché au joueur [mot, sens]
// À faire relire par de vrais supporters : une expression mal placée s'entend tout de suite.
const PARLER = {
  176: { lang: 'parler marseillais', mate: 'collègue', hello: 'Oh collègue, bien ou bien ?', saved: 'C\'est posé, collègue', miss: 'Peuchère…', great: 'Tarpin bien joué !', fail: 'Peuchère, zéro pointé. On craint dégun, on se refait samedi.', hurry: 'Bouge-toi, fada :', nobody: 'Y a dégun ici.', cheers: 'Santé, collègue !', bye: 'À la revoyure, collègue.',
    words: [['dégun', 'personne (« on craint dégun » : on ne craint personne)'], ['tarpin', 'très, beaucoup'], ['fada', 'fou, mais on le dit avec tendresse'], ['peuchère', 'le pauvre, quelle misère'], ['minot', 'gamin'], ['mettre le oaï', 'mettre l\'ambiance, le bazar'], ['engatse', 'embrouille, galère']] },
  160: { lang: 'argot parisien', mate: 'titi', hello: 'Bien ou quoi, titi ?', saved: 'C\'est carré', miss: 'La loose…', great: 'Ça, c\'est Paname !', fail: 'Zéro pointé, la loose. On se refait au prochain match.', hurry: 'Magne-toi, titi :', nobody: 'Y a pas un chat.', cheers: 'À la tienne, titi !', bye: 'Allez, salut Paname.',
    words: [['Paname', 'Paris'], ['titi', 'gamin de Paris, et joueur formé au club'], ['se magner', 'se dépêcher'], ['c\'est carré', 'c\'est réglé, impeccable'], ['Ô Ville Lumière', 'le chant du Parc'], ['le Virage', 'la tribune des ultras, côté Auteuil']] },
  167: { lang: 'parler lyonnais', mate: 'gone', hello: 'Salut les gones !', saved: 'J\'y ai noté, gone', miss: 'Une belle bugne…', great: 'Bien joué, gone !', fail: 'Zéro point : tu t\'es pris une bugne. À cha peu, tu remonteras.', hurry: 'Débaroule, gone :', nobody: 'Y a pas un pelo.', cheers: 'Santé, et rendez-vous au mâchon !', bye: 'À la revoyure, gone.',
    words: [['gone', 'gamin, enfant de Lyon'], ['fenotte', 'fille, femme'], ['pelo', 'type, gars (« pas un pelo » : personne)'], ['bugne', 'beignet de carnaval… ou coup reçu'], ['à cha peu', 'petit à petit'], ['débarouler', 'dévaler, arriver en trombe'], ['mâchon', 'casse-croûte lyonnais du matin'], ['j\'y sais', 'je le sais : à Lyon, on met des « y » partout']] },
  175: { lang: 'ch\'ti', mate: 'biloute', hello: 'Cha va, biloute ?', saved: 'Ch\'est noté, biloute', miss: 'Arrête eud\' braire…', great: 'Ch\'est du bieau, biloute !', fail: 'Zéro point… Arrête eud\' braire, in f\'ra mieux samedi.', hurry: 'Saque eud\'dins, biloute :', nobody: 'Y a pas un cat.', cheers: 'À t\'santé, biloute !', bye: 'À l\'arvoyure, biloute.',
    words: [['biloute', 'terme affectueux : « mon gars »'], ['min tiot', 'mon petit'], ['braire', 'pleurer'], ['saque eud\'dins', 'vas-y, fonce'], ['ch\'est du bieau', 'c\'est du beau'], ['pas un cat', 'pas un chat, personne'], ['à l\'arvoyure', 'au revoir'], ['gaillette', 'morceau de charbon, et le nom du centre d\'entraînement du club']] },
  166: { lang: 'ch\'ti lillois', mate: 'min tiot', hello: 'Salut à tertous !', saved: 'Ch\'est noté, min tiot', miss: 'Qué misère…', great: 'Ch\'est fin bieau, min tiot !', fail: 'Zéro point, qué misère. Faut pas braire, in s\'rattrapera.', hurry: 'Dépêche-te, min tiot :', nobody: 'Y a pas un cat.', cheers: 'À t\'santé, min tiot !', bye: 'À l\'arvoyure.',
    words: [['tertous', 'tout le monde'], ['min tiot', 'mon petit'], ['braire', 'pleurer'], ['drache', 'grosse averse'], ['ducasse', 'fête de quartier, kermesse'], ['babache', 'nigaud'], ['wassingue', 'serpillière'], ['à l\'arvoyure', 'au revoir']] },
  174: { lang: 'monégasque', mate: 'l\'ami', hello: 'Bon giurnu !', saved: 'C\'est noté. Daghe !', miss: 'Aïe, le Rocher tremble…', great: 'Daghe Munegu !', fail: 'Zéro point. Le Rocher en a vu d\'autres : daghe !', hurry: 'Daghe, daghe :', nobody: 'Personne sur le Rocher.', cheers: 'Santé, l\'ami !', bye: 'A se revëde.',
    words: [['Daghe Munegu', 'Allez Monaco'], ['Munegu', 'Monaco, en monégasque'], ['bon giurnu', 'bonjour'], ['a se revëde', 'au revoir'], ['le Rocher', 'la vieille ville, et par extension la Principauté']] },
  2502: { lang: 'nissart', mate: 'pitchoun', hello: 'Bouòn jou, pitchoun !', saved: 'C\'est noté. Sian d\'aqui', miss: 'Mèfi, ça pique…', great: 'Issa Nissa !', fail: 'Zéro point. Mèfi, pitchoun : on se reprend au prochain match.', hurry: 'Mèfi, pitchoun :', nobody: 'Y a degun.', cheers: 'Santé, et une part de socca !', bye: 'Baieta !',
    words: [['Issa Nissa', 'Allez Nice'], ['mèfi', 'attention ! (et le nom de l\'aigle du club)'], ['pitchoun', 'petit'], ['degun', 'personne'], ['sian d\'aqui', 'on est d\'ici'], ['baieta', 'bise, et salut'], ['Nissa la Bella', 'l\'hymne de la ville, chanté au stade'], ['socca', 'la galette de pois chiches, brûlante']] },
  169: { lang: 'breton et parler rennais', mate: 'mon gars', hello: 'Demat !', saved: 'C\'est noté. Trugarez', miss: 'Ça manque de reuz…', great: 'Mat eo ! Y a du reuz !', fail: 'Zéro point : ça manque de reuz. On remet ça au Roazhon Park.', hurry: 'Dépêche-toi, la galette-saucisse n\'attend pas :', nobody: 'Personne, pas un chat.', cheers: 'Yec\'hed mat !', bye: 'Kenavo !',
    words: [['Roazhon', 'Rennes, en breton'], ['demat', 'bonjour'], ['mat eo', 'c\'est bien'], ['du reuz', 'du bruit, de l\'ambiance'], ['trugarez', 'merci'], ['yec\'hed mat', 'santé !'], ['kenavo', 'au revoir'], ['galette-saucisse', 'le casse-croûte du stade, avec sa chanson']] },
  6997: { lang: 'breton et parler brestois', mate: 'Ti Zef', hello: 'Demat, Ti Zef !', saved: 'C\'est noté, Brest même', miss: 'T\'étais dans le lagen…', great: 'Mat-tre ! Quelle startijenn !', fail: 'Zéro point : t\'étais dans le lagen ou quoi ?', hurry: 'Un peu de startijenn, Ti Zef :', nobody: 'Personne à l\'horizon.', cheers: 'Yec\'hed mat !', bye: 'Kenavo !',
    words: [['Ti Zef', 'Brestois pur jus'], ['zef', 'le vent'], ['Brest même', 'de Brest, le vrai'], ['startijenn', 'énergie, peps'], ['être dans le lagen', 'être à l\'ouest'], ['mat-tre', 'très bien'], ['yec\'hed mat', 'santé !'], ['kenavo', 'au revoir']] },
  273: { lang: 'breton', mate: 'moussaillon', hello: 'Demat, les Merlus !', saved: 'C\'est noté. Trugarez', miss: 'Marée basse…', great: 'Mat eo ! Les Merlus frétillent.', fail: 'Zéro point : marée basse. Ça remontera.', hurry: 'Hardi, moussaillon :', nobody: 'Personne sur le quai.', cheers: 'Yec\'hed mat !', bye: 'Kenavo !',
    words: [['An Oriant', 'Lorient, en breton'], ['demat', 'bonjour'], ['mat eo', 'c\'est bien'], ['degemer mat', 'bienvenue'], ['trugarez', 'merci'], ['yec\'hed mat', 'santé !'], ['kenavo', 'au revoir']] },
  180: { lang: 'alsacien', mate: 'mon vieux', hello: 'Salü bisamme !', saved: 'C\'est noté. Merci vielmols', miss: 'O yé…', great: 'Hopla, ça c\'est du Racing !', fail: 'Zéro point, o yé… Hopla, on se refait à la Meinau.', hurry: 'Hopla, dépêche-toi :', nobody: 'Personne, gell ?', cheers: 'S\'gilt !', bye: 'Salü, bis bald !',
    words: [['hopla', 'allez, c\'est parti'], ['salü bisamme', 'salut tout le monde'], ['s\'gilt', 'santé !'], ['gell ?', 'n\'est-ce pas ?'], ['o yé', 'oh là là'], ['merci vielmols', 'merci beaucoup'], ['Jetzt geht\'s los', '« c\'est parti », chanté à la Meinau'], ['schmoutz', 'bisou']] },
  179: { lang: 'parler toulousain', mate: 'pitchoun', hello: 'Adiu, pitchoun !', saved: 'C\'est noté, té', miss: 'Macarel…', great: 'Boudu, quel prono !', fail: 'Zéro point, macarel : une sacrée rouste. Fai tirar !', hurry: 'Fai tirar, pitchoun :', nobody: 'Y a degun.', cheers: 'Santé, et une chocolatine pour la route !', bye: 'Adiu !',
    words: [['boudu', 'bon sang ! (l\'étonnement)'], ['macarel', 'zut alors'], ['fai tirar', 'vas-y, en avant'], ['adiu', 'salut'], ['degun', 'personne'], ['rouméguer', 'râler'], ['ça me daille', 'ça m\'embête'], ['chocolatine', 'ce que le reste du pays appelle pain au chocolat']] },
  172: { lang: 'parler bourguignon', mate: 'mon gars', hello: 'Ça va-t\'y, mon gars ?', saved: 'C\'est noté. Faut pas gâcher', miss: 'T\'es gaugé…', great: 'Ça, c\'est pas peut !', fail: 'Zéro point : t\'es gaugé, mon gars. Faut pas gâcher la prochaine.', hurry: 'Faut pas gâcher, mon gars :', nobody: 'Y a personne.', cheers: 'Santé, au chablis !', bye: 'À la revoyure !',
    words: [['peut, peute', 'laid (« c\'est pas peut » : c\'est beau)'], ['gaugé', 'trempé jusqu\'aux os'], ['beurdin', 'nigaud'], ['treuffe', 'pomme de terre'], ['faut pas gâcher', 'la devise de Guy Roux'], ['à la revoyure', 'au revoir']] },
  7868: { lang: 'parler angevin', mate: 'mon gars', hello: 'Salut la compagnie !', saved: 'C\'est noté', miss: 'Ça mouille…', great: 'Une guerouée de points !', fail: 'Zéro point : ça mouille sur tes pronos. Douceur angevine, ça reviendra.', hurry: 'Arrête de berdasser :', nobody: 'Y a personne.', cheers: 'Santé, à la fillette !', bye: 'Topette !',
    words: [['topette', 'au revoir'], ['berdasser', 'bavarder sans fin'], ['une guerouée', 'une tapée, beaucoup'], ['ça mouille', 'il pleut'], ['fillette', 'la demi-bouteille de vin d\'Anjou'], ['la douceur angevine', 'l\'art de vivre local, signé Du Bellay']] },
  3236: { lang: 'parler normand', mate: 'mon gars', hello: 'Boujou !', saved: 'C\'est noté', miss: 'P\'t-êt\' ben qu\'non…', great: 'Ça, c\'est du doyen !', fail: 'Zéro point. P\'t-êt\' ben qu\'oui la prochaine fois.', hurry: 'Grouille, mon gars :', nobody: 'Pas un horsain, pas un chat.', cheers: 'Santé, au cidre !', bye: 'Boujou, à tantôt !',
    words: [['boujou', 'bonjour, bise et au revoir à la fois'], ['horsain', 'celui qui n\'est pas d\'ici'], ['p\'t-êt\' ben qu\'oui, p\'t-êt\' ben qu\'non', 'la réponse normande'], ['à tantôt', 'à tout à l\'heure'], ['il mouille', 'il pleut'], ['le doyen', 'le HAC, plus ancien club de France (1872)']] },
  6851: { lang: 'argot parisien', mate: 'l\'ami', hello: 'Salut Paname !', saved: 'C\'est carré', miss: 'La loose…', great: 'Paname est bleu !', fail: 'Zéro pointé. On se refait au prochain match.', hurry: 'Magne-toi, l\'ami :', nobody: 'Y a pas un chat.', cheers: 'À la tienne !', bye: 'Allez, salut.',
    words: [['Paname', 'Paris'], ['se magner', 'se dépêcher'], ['c\'est carré', 'c\'est réglé, impeccable'], ['la loose', 'la poisse']] },
  2697: { lang: 'parler sarthois', mate: 'mon gars', hello: 'Ça va-ti, mon gars ?', saved: 'C\'est noté', miss: 'Sortie de piste…', great: 'Pole position !', fail: 'Zéro point : sortie de piste. On repart des stands.', hurry: 'Mets les gaz, mon gars :', nobody: 'Y a personne dans les stands.', cheers: 'Santé, et une tartine de rillettes !', bye: 'À la revoyure !',
    words: [['ça va-ti ?', 'ça va ?'], ['la goule', 'la bouche, la figure'], ['pochon', 'sac'], ['chopine', 'la demi-bouteille'], ['les rillettes', 'la fierté locale, avec les 24 Heures']] },
  170: { lang: 'parler champenois', mate: 'mon gars', hello: 'Salut les Troyens !', saved: 'C\'est noté', miss: 'Ça manque de bulles…', great: 'Champagne !', fail: 'Zéro point : ça manque de bulles. On débouchera la prochaine.', hurry: 'Grouille, mon gars :', nobody: 'Y a personne.', cheers: 'Champagne !', bye: 'À tantôt !',
    words: [['beuquer', 'regarder, jeter un œil'], ['arcandier', 'bricoleur pas très doué'], ['à tantôt', 'à tout à l\'heure'], ['l\'andouillette', 'la spécialité de Troyes, qu\'on défend comme son club']] },
};
// Les affiches qui ont un nom
const DERBIES = [
  [176, 160, 'Le Classique'], [176, 167, 'L\'Olympico'], [175, 166, 'Le derby du Nord'], [2502, 174, 'Le derby de la Côte d\'Azur'],
  [169, 6997, 'Le derby breton'], [169, 273, 'Le derby breton'], [6997, 273, 'Le derby breton'], [160, 6851, 'Le derby parisien'],
];

const { all } = require('./db');
let cache = null;
function load() {
  const teams = all('SELECT id, ext_id FROM teams');
  if (cache && cache.n === teams.length) return cache;
  const idOf = new Map(teams.map((t) => [Number(t.ext_id), t.id]));
  const packs = {};
  // « de l'OM », « du PSG », « du Mans FC » : la bonne contraction, calculée une fois
  const de = (le) => (/^l'/i.test(le) ? `de ${le}` : /^les /i.test(le) ? `des ${le.slice(4)}` : /^le /i.test(le) ? `du ${le.slice(3)}` : `de ${le}`);
  const at = (home) => (/^l'/i.test(home) ? `à ${home}` : /^le /i.test(home) ? `au ${home.slice(3)}` : /^la /i.test(home) ? `à ${home}` : `à ${home}`);
  for (const t of teams) if (PACKS[t.ext_id]) packs[t.id] = { ...PACKS[t.ext_id], de: de(PACKS[t.ext_id].le), at: at(PACKS[t.ext_id].home), p: PARLER[t.ext_id] || null };
  const derbies = new Map();
  for (const [a, b, name] of DERBIES) if (idOf.has(a) && idOf.has(b)) { derbies.set(`${idOf.get(a)}-${idOf.get(b)}`, name); derbies.set(`${idOf.get(b)}-${idOf.get(a)}`, name); }
  cache = { n: teams.length, packs, derbies };
  return cache;
}
const packs = () => load().packs;
const packOf = (teamId) => (teamId ? load().packs[teamId] || null : null);
const derbyName = (homeId, awayId) => load().derbies.get(`${homeId}-${awayId}`) || null;
const derbyNames = () => Object.fromEntries(load().derbies);

module.exports = { packs, packOf, derbyName, derbyNames };
