// Applies the saved theme and density before first paint. Served as a file because the panel CSP
// (default-src 'self') blocks inline scripts. Load it synchronously in <head>.
(function () {
  try {
    var raw = localStorage.getItem('yunpanel.ui.preferences.v1');
    if (raw !== null) {
      var prefs = JSON.parse(raw);
      if (prefs && prefs.theme === 'light') {
        document.documentElement.dataset.wsTheme = 'light';
      } else if (prefs && prefs.theme === 'system') {
        var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        document.documentElement.dataset.wsTheme = dark ? 'dark' : 'light';
      } else if (prefs && prefs.theme === 'dark') {
        document.documentElement.dataset.wsTheme = 'dark';
      }
      if (prefs && (prefs.density === 'comfortable' || prefs.density === 'compact')) {
        document.documentElement.dataset.wsDensity = prefs.density;
      }
    }
  } catch (_) {}
})();
