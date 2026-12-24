'use strict';
// Écussons officiels des clubs : téléchargés une fois chez le fournisseur de données, puis servis
// depuis notre propre domaine (aucune dépendance à un site tiers quand un joueur ouvre l'app).
// TEAM_LOGOS=off revient aux pastilles de couleur.
const fs = require('fs');
const path = require('path');
const { all, run, DB_FILE } = require('./db');
const provider = require('./provider-espn');

const ON = process.env.TEAM_LOGOS !== 'off' && DB_FILE !== ':memory:';
const DIR = path.join(process.env.DATA_DIR || path.dirname(DB_FILE), 'logos');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  // On ne garde qu'une vraie image PNG de taille raisonnable
  return buf.length > 200 && buf.length < 400e3 && buf.subarray(0, 4).equals(PNG) ? buf : null;
}

let busy = false;
async function refresh() {
  if (!ON || busy) return 0;
  busy = true;
  let done = 0;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    for (const t of all('SELECT id, ext_id, logo_v FROM teams')) {
      const file = path.join(DIR, `${t.id}.png`);
      if (fs.existsSync(file)) { if (!t.logo_v) run('UPDATE teams SET logo_v = ? WHERE id = ?', Math.round(fs.statSync(file).mtimeMs), t.id); continue; }
      let buf = null;
      for (const url of provider.logoUrls(t.ext_id)) {
        buf = await download(url).catch(() => null);
        if (buf) break;
      }
      if (!buf) continue;
      fs.writeFileSync(file + '.tmp', buf);
      fs.renameSync(file + '.tmp', file);
      run('UPDATE teams SET logo_v = ? WHERE id = ?', Date.now(), t.id);
      done++;
    }
  } finally { busy = false; }
  if (done) console.log(`[logos] ${done} écusson(s) de club enregistré(s)`);
  return done;
}

const urlOf = (t) => (ON && t.logo_v ? `/logos/${t.id}.png?v=${t.logo_v}` : null);

module.exports = { ON, DIR, refresh, urlOf };
