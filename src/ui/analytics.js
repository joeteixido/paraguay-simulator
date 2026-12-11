// Game events for Google Analytics (gtag.js, loaded in index.html). Only numbers about
// the game are sent (score, rank, chaos level, duration): never the nickname or any
// personal data. Does nothing on localhost, in tests, or when the tag is not loaded.
export function track(event, params = {}) {
  if (typeof window === 'undefined' || !window.__analyticsOn || typeof window.gtag !== 'function') return;
  window.gtag('event', event, params);
}
