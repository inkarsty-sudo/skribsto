// Apply the persisted theme before first paint to avoid a flash.
// Loaded as a classic (blocking) script from index.html so it runs before
// the deferred app bundle; kept external so the webview CSP can stay
// `script-src 'self'` with no `'unsafe-inline'`.
try {
  var t = localStorage.getItem("skribsto.theme");
  if (t) document.documentElement.dataset.theme = t;
} catch (e) {
  /* private mode etc. — fall back to default (dark) */
}