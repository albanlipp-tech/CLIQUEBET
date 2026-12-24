'use strict';
// Diffuseurs : le nom saisi (par défaut ou match par match) est reconnu et accompagné du logo officiel de la chaîne.
// `logo` : version complète (page du match) ; `mark` : version compacte pour les cartes (à défaut, la version complète).
// Un diffuseur inconnu reste affiché en texte. TV_LOGOS=off revient au texte partout.
const ON = process.env.TV_LOGOS !== 'off';
const KNOWN = [
  { name: 'Ligue 1+', re: /ligue\s*1\s*(\+|plus)|^l1\s*\+$/i, logo: 'ligue1plus.png', mark: 'ligue1plus-mark.png' },
  { name: 'DAZN', re: /dazn/i, logo: 'dazn.png' },
  { name: 'Prime Video', re: /prime/i, logo: 'prime.png' },
];
const NAMES = KNOWN.map((k) => k.name);

function of(name) {
  const n = String(name || '').trim();
  if (!n) return null;
  const k = ON && KNOWN.find((x) => x.re.test(n));
  if (!k) return { name: n, logo: null, mark: null };
  return { name: k.name, logo: `/img/tv/${k.logo}`, mark: `/img/tv/${k.mark || k.logo}` };
}

module.exports = { of, NAMES };
