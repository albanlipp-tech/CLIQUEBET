'use strict';
// Météo au coup d'envoi de chaque match à venir, au stade où il se joue.
// Deux services gratuits et sans clé : Open-Meteo d'abord (prévisions heure par heure à 16 jours), MET Norway en secours (9 jours).
// WEATHER=off coupe tout ; WEATHER=met-no ou WEATHER=open-meteo force un seul service.
// Aucune donnée de joueur n'est envoyée : seulement les coordonnées du stade.
const { all, get, run, db } = require('./db');
const { now } = require('./time');

const MODE = process.env.WEATHER || 'auto';
const ON = MODE !== 'off';
const UA = process.env.WEATHER_UA || 'football-predictions-app/1.0';
const HOUR = 3600e3;

db.exec(`CREATE TABLE IF NOT EXISTS match_weather (
  match_id INTEGER PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  fetched_at INTEGER NOT NULL,
  data TEXT NOT NULL
)`);

// Coordonnées des stades, par identifiant du club qui reçoit chez le fournisseur du calendrier
const STADIUMS = {
  176: [43.2698, 5.3959], 160: [48.8414, 2.2530], 167: [45.7653, 4.9822], 175: [50.4328, 2.8150], 166: [50.6119, 3.1305], 174: [43.7277, 7.4155],
  2502: [43.7052, 7.1926], 169: [48.1075, -1.7128], 6997: [48.4029, -4.4617], 273: [47.7488, -3.3692], 180: [48.5600, 7.7550], 179: [43.5833, 1.4341],
  172: [47.7868, 3.5886], 7868: [47.4605, -0.5308], 3236: [49.4989, 0.1697], 6851: [48.8431, 2.2529], 2697: [47.9589, 0.2247], 170: [48.3077, 4.0985],
};

const SKY = {
  clear: ['☀️', 'Ciel dégagé'], partly: ['⛅', 'Éclaircies'], cloudy: ['☁️', 'Couvert'], fog: ['🌫️', 'Brouillard'],
  drizzle: ['🌦️', 'Bruine'], rain: ['🌧️', 'Pluie'], showers: ['🌦️', 'Averses'], snow: ['🌨️', 'Neige'], storm: ['⛈️', 'Orage'],
};
// Codes météo de l'OMM (Open-Meteo)
const wmo = (c) => (c === 0 ? 'clear' : c <= 2 ? 'partly' : c === 3 ? 'cloudy' : c <= 48 ? 'fog' : c <= 57 ? 'drizzle' : c <= 67 ? 'rain' : c <= 77 ? 'snow' : c <= 82 ? 'showers' : c <= 86 ? 'snow' : 'storm');
// Symboles de MET Norway (« lightrainshowers_day », « heavysnow »…)
const metno = (s) => { s = String(s || ''); return /thunder/.test(s) ? 'storm' : /snow|sleet/.test(s) ? 'snow' : /showers/.test(s) ? 'showers' : /lightrain|drizzle/.test(s) ? 'drizzle' : /rain/.test(s) ? 'rain' : /fog/.test(s) ? 'fog' : /partlycloudy|fair/.test(s) ? 'partly' : /cloudy/.test(s) ? 'cloudy' : 'clear'; };

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`météo indisponible (${res.status})`);
  return res.json();
}
const r1 = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10) / 10);

// Lecture d'une réponse Open-Meteo pour l'heure du coup d'envoi
function parseOpenMeteo(json, kickoffMs) {
  const h = json && json.hourly;
  if (!h || !Array.isArray(h.time)) return null;
  const want = new Date(Math.floor(kickoffMs / HOUR) * HOUR).toISOString().slice(0, 13) + ':00';
  const i = h.time.indexOf(want);
  if (i < 0 || h.temperature_2m[i] == null) return null;
  const pick = (k) => (h[k] ? h[k][i] : null);
  return { sky: wmo(Number(pick('weather_code'))), temp: r1(pick('temperature_2m')), feels: r1(pick('apparent_temperature')), rain: r1(pick('precipitation')), rainProb: pick('precipitation_probability') == null ? null : Math.round(pick('precipitation_probability')), wind: r1(pick('wind_speed_10m')), gusts: r1(pick('wind_gusts_10m')), source: 'Open-Meteo' };
}
// Lecture d'une réponse MET Norway : l'échéance la plus proche du coup d'envoi (heure par heure, puis par 6 heures au-delà de 2 à 3 jours)
function parseMetNo(json, kickoffMs) {
  const ts = json && json.properties && json.properties.timeseries;
  if (!Array.isArray(ts) || !ts.length) return null;
  let best = null, gap = Infinity;
  for (const t of ts) { const d = Math.abs(Date.parse(t.time) - kickoffMs); if (d < gap) { gap = d; best = t; } }
  if (!best || gap > 3.5 * HOUR) return null;
  const now = best.data.instant.details, nx = best.data.next_1_hours || best.data.next_6_hours || {};
  const hours = best.data.next_1_hours ? 1 : 6, mm = nx.details ? nx.details.precipitation_amount : null;
  return { sky: metno(nx.summary && nx.summary.symbol_code), temp: r1(now.air_temperature), feels: null, rain: mm == null ? null : r1(mm / hours), rainProb: null, wind: r1(now.wind_speed * 3.6), gusts: now.wind_speed_of_gust == null ? null : r1(now.wind_speed_of_gust * 3.6), source: 'MET Norway' };
}

async function forecast(lat, lon, kickoffMs) {
  const errors = [];
  if (MODE !== 'met-no') {
    try {
      const day = new Date(kickoffMs).toISOString().slice(0, 10);
      const w = parseOpenMeteo(await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m&wind_speed_unit=kmh&timezone=UTC&start_date=${day}&end_date=${day}`), kickoffMs);
      if (w) return w;
    } catch (e) { errors.push(e.message); }
  }
  if (MODE !== 'open-meteo') {
    try { const w = parseMetNo(await getJson(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`), kickoffMs); if (w) return w; } catch (e) { errors.push(e.message); }
  }
  if (errors.length) throw new Error(errors.join(' ; '));
  return null; // hors de portée des prévisions
}

// Ce que l'app affiche : l'icône, le libellé, et une alerte quand les conditions pèsent vraiment sur le jeu
function view(w) {
  if (!w) return null;
  const [icon, label] = SKY[w.sky] || SKY.cloudy;
  const notes = [];
  if ((w.gusts || 0) >= 60 || (w.wind || 0) >= 40) notes.push('vent fort');
  if ((w.rain || 0) >= 2) notes.push('forte pluie');
  if (w.sky === 'snow') notes.push('neige');
  if (w.sky === 'storm') notes.push('orage');
  if (w.sky === 'fog') notes.push('brouillard');
  if (w.temp != null && w.temp <= 0) notes.push('gel');
  if (w.temp != null && w.temp >= 30) notes.push('forte chaleur');
  return { icon, label, temp: w.temp, feels: w.feels, rain: w.rain, rainProb: w.rainProb, wind: w.wind, gusts: w.gusts, alert: notes.length ? notes.join(', ') : null, source: w.source, at: w.at || null };
}

// Petit cache par processus (5 minutes) : la mise à jour peut avoir lieu dans un autre processus web
const cache = new Map();
function of(matchId) {
  if (!ON) return null;
  const c = cache.get(matchId);
  if (c && Date.now() - c.at < 5 * 60e3) return c.v;
  const row = get('SELECT data, fetched_at FROM match_weather WHERE match_id = ?', matchId);
  let v = null;
  if (row) { try { v = view({ ...JSON.parse(row.data), at: new Date(row.fetched_at).toISOString() }); } catch { v = null; } }
  if (cache.size > 2000) cache.clear();
  cache.set(matchId, { at: Date.now(), v });
  return v;
}

// Mise à jour : les matchs des 14 prochains jours, toutes les 3 heures (toutes les heures la veille et le jour du match).
// La météo d'un match commencé n'est plus touchée : elle reste celle du coup d'envoi.
let busy = false;
async function refresh(max = 9) {
  if (!ON || busy) return 0;
  busy = true;
  let done = 0;
  try {
    const t = Number(now());
    const rows = all(`SELECT m.id, m.kickoff, t.ext_id, w.fetched_at FROM matches m JOIN teams t ON t.id = m.home_id LEFT JOIN match_weather w ON w.match_id = m.id
      WHERE m.status = 'scheduled' AND m.kickoff BETWEEN ? AND ? ORDER BY m.kickoff`, new Date(t).toISOString(), new Date(t + 14 * 24 * HOUR).toISOString());
    for (const m of rows) {
      if (done >= max) break;
      const k = Date.parse(m.kickoff), age = t - (m.fetched_at || 0);
      if (age < (k - t < 36 * HOUR ? HOUR : 3 * HOUR)) continue;
      const pos = STADIUMS[m.ext_id];
      if (!pos) continue;
      try {
        const w = await forecast(pos[0], pos[1], k);
        if (w) { run('INSERT INTO match_weather(match_id, fetched_at, data) VALUES(?,?,?) ON CONFLICT(match_id) DO UPDATE SET fetched_at = excluded.fetched_at, data = excluded.data', m.id, t, JSON.stringify(w)); cache.delete(m.id); }
        else if (!m.fetched_at) continue;
        done++;
      } catch (e) { console.warn('[météo]', e.message); break; } // service en panne ou quota atteint : on réessaiera au prochain passage
      await new Promise((r) => setTimeout(r, 400));
    }
  } finally { busy = false; }
  return done;
}

module.exports = { of, refresh, forecast, parseOpenMeteo, parseMetNo, view, STADIUMS, ON };
