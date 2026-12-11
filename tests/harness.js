// Minimal dependency-free browser test harness.
const tests = [];
export function test(name, fn) { tests.push({ name, fn }); }

export class AssertionError extends Error {}
export function assert(cond, msg = 'assertion failed') { if (!cond) throw new AssertionError(msg); }
export function eq(a, b, msg = '') { if (a !== b) throw new AssertionError(`${msg} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

export async function run(outEl) {
  const lines = [];
  let passed = 0;
  const t0 = performance.now();
  for (const t of tests) {
    const s = performance.now();
    try {
      const note = await t.fn();
      passed++;
      lines.push(`PASS  ${t.name} (${Math.round(performance.now() - s)} ms)${note ? `\n      ${note}` : ''}`);
    } catch (e) {
      lines.push(`FAIL  ${t.name}\n      ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e}`);
    }
  }
  const summary = `${passed === tests.length ? 'ALL PASSED' : 'FAILURES'}: ${passed}/${tests.length} in ${Math.round(performance.now() - t0)} ms`;
  outEl.textContent = `${summary}\n\n${lines.join('\n')}`;
  document.title = summary;
  document.body.dataset.done = '1';
  return { passed, total: tests.length };
}
