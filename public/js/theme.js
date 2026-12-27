// Apparence : sombre, clair ou automatique (suit le téléphone). Chargé avant l'app, pour que l'écran s'ouvre tout de suite dans la bonne couleur.
// Le choix est gardé sur l'appareil. Sans choix, l'app reste sombre.
(() => {
  const root = document.documentElement, mq = window.matchMedia('(prefers-color-scheme: light)');
  const get = () => { try { const v = localStorage.getItem('cb_theme'); return v === 'light' || v === 'auto' ? v : 'dark'; } catch { return 'dark'; } };
  let choice = get();
  const isLight = () => choice === 'light' || (choice === 'auto' && mq.matches);
  const apply = () => {
    root.dataset.theme = isLight() ? 'light' : 'dark';
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = isLight() ? '#F4F3EF' : '#0B0C0E';
    window.dispatchEvent(new Event('cb-theme'));
  };
  const set = (v) => { choice = v; try { localStorage.setItem('cb_theme', v); } catch { /* stockage indisponible : le choix vaut pour cette visite */ } apply(); };
  mq.addEventListener('change', () => { if (choice === 'auto') apply(); });
  window.cbTheme = { get: () => choice, set, isLight };
  apply();
})();
