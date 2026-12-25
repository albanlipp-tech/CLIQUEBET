'use strict';
// Palette tactique : place un onze sur le terrain à partir du poste occupé par chaque titulaire.
// Le fournisseur donne un poste fin par joueur et par match (« Défenseur central gauche », « Milieu offensif »…) :
// on en déduit les lignes de l'équipe, donc son système (4-2-3-1, 3-5-2…), sans rien inventer.
// Coordonnées en pourcentage du terrain : x de gauche à droite, y = 0 côté but adverse, 100 côté de son propre but.

// poste fin -> [ligne, côté]. Lignes : 0 gardien, 1 défense, 2 sentinelle, 3 milieu, 4 soutien, 5 attaque. Côté : -3 (gauche) à 3 (droite).
const SLOT = {
  'Gardien': [0, 0],
  'Latéral gauche': [1, -2], 'Défenseur central gauche': [1, -1], 'Défenseur central': [1, 0], 'Libéro': [1, 0], 'Défenseur central droit': [1, 1], 'Latéral droit': [1, 2],
  'Milieu défensif': [2, 0],
  'Piston gauche': [3, -3], 'Milieu gauche': [3, -2], 'Milieu axial gauche': [3, -1], 'Milieu axial': [3, 0], 'Milieu axial droit': [3, 1], 'Milieu droit': [3, 2], 'Piston droit': [3, 3],
  'Milieu offensif gauche': [4, -1], 'Milieu offensif': [4, 0], 'Milieu offensif droit': [4, 1],
  'Ailier gauche': [5, -2], 'Attaquant gauche': [5, -2], 'Attaquant axe gauche': [5, -1], 'Avant-centre': [5, 0], 'Attaquant axe droit': [5, 1], 'Attaquant droit': [5, 2], 'Ailier droit': [5, 2],
};
const BY_POS = { G: [0, 0], D: [1, 0], M: [3, 0], A: [5, 0] };
const slotOf = (fine, pos) => SLOT[fine] || BY_POS[pos] || BY_POS.M;
const HALF = { 1: 0, 2: 15, 3: 27, 4: 37, 5: 40 }; // demi-largeur occupée par une ligne de n joueurs

/**
 * Place un onze. `list` : [{ fine, pos, … }] ; rend { formation, players } où chaque joueur reçoit x, y et sa ligne.
 * Une ligne se répartit sur la largeur, de la gauche vers la droite : deux « milieux gauche et droit » seuls devant la défense
 * forment bien un double pivot, quatre milieux une ligne de quatre.
 */
function layout(list) {
  const items = list.map((p, i) => { const [row, side] = slotOf(p.fine, p.pos); return { p, i, row, side }; });
  const rows = [...new Set(items.filter((x) => x.row > 0).map((x) => x.row))].sort((a, b) => a - b);
  const yOf = (row) => { const k = rows.indexOf(row); return rows.length === 1 ? 46 : Math.round(75 - k * (59 / (rows.length - 1))); };
  const out = [];
  for (const row of [0, ...rows]) {
    const line = items.filter((x) => x.row === row).sort((a, b) => (a.side - b.side) || (a.i - b.i));
    const n = line.length, half = HALF[n] != null ? HALF[n] : 42;
    line.forEach((x, j) => {
      const wide = n >= 4 && (j === 0 || j === n - 1); // latéraux et excentrés un cran plus haut que l'axe
      out.push({ ...x.p, row, x: n === 1 ? 50 : Math.round(50 - half + j * ((2 * half) / (n - 1))), y: row === 0 ? 91 : yOf(row) - (wide ? 3 : 0) });
    });
  }
  return { formation: rows.map((r) => items.filter((x) => x.row === r).length).join('-'), players: out };
}

module.exports = { SLOT, slotOf, layout };
