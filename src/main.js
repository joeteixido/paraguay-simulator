import { loadContent, validateContent } from './engine/content.js';
import { createApp } from './ui/app.js';

const params = new URLSearchParams(location.search);
const root = document.getElementById('app');

try {
  const content = await loadContent();
  const errors = validateContent(content);
  if (errors.length) console.warn('[content] problemas de datos:', errors);
  const seedParam = params.get('seed');
  const app = createApp(root, content, {
    debug: params.get('debug') === '1',
    seed: seedParam != null && seedParam !== '' ? seedParam : null,
  });
  app.showStart();
  if (params.get('autostart') === '1') app.startGame();
  window.__pps = app; // handy for manual QA in the console
} catch (err) {
  root.innerHTML = `<p class="boot-error">No se pudo iniciar el juego. ${String(err.message || err)}</p>`;
  console.error(err);
}
