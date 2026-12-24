'use strict';
// Horloge centrale. FAKE_NOW (date ISO) permet de simuler une date pour les démos et les tests.
let offset = 0;
if (process.env.FAKE_NOW) {
  const t = Date.parse(process.env.FAKE_NOW);
  if (!Number.isNaN(t)) offset = t - Date.now();
}
const now = () => Date.now() + offset;
const nowIso = () => new Date(now()).toISOString();
const setNow = (iso) => { offset = Date.parse(iso) - Date.now(); };
module.exports = { now, nowIso, setNow };
