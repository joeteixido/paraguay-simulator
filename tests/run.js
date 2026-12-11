import { run } from './harness.js';

const report = document.getElementById('report');
window.addEventListener('error', (e) => { report.textContent += `\nUNCAUGHT: ${e.message}`; });
window.addEventListener('unhandledrejection', (e) => { report.textContent += `\nUNHANDLED: ${e.reason}`; document.title = 'FAILURES: unhandled rejection'; });

const only = new URLSearchParams(location.search).get('suite');
const suites = only ? [only] : ['engine', 'ui'];
for (const s of suites) await import(`./${s}.test.js`);
await run(report);
