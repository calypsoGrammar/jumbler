import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('Spiderweb verify keeps its presets and audit and runs the local ESLint', async () => {
  const rules = JSON.parse(await read('.spiderweb/verify.json'));

  assert.deepEqual(rules.extends, ['escape-hatches', 'swallowed-errors', 'comments', 'graph', 'javascript', 'secrets']);
  assert.deepEqual(rules.tools.find(tool => tool.id === 'npm-audit').stages, ['release']);
  assert.deepEqual(rules.tools.find(tool => tool.id === 'eslint'), {
    id: 'eslint',
    format: 'eslint',
    command: ['npx', 'eslint', '.', '--format', 'json'],
    severity: 'warning',
    why: 'ESLint reports it.',
  });
});

test('ESLint ignores generated output', async () => {
  const eslint = new ESLint({ cwd: root });

  assert.ok(await eslint.isPathIgnored('dist/assets/index.js'));
  assert.ok(!await eslint.isPathIgnored('src/javascripts/main.js'));
});

test('ESLint knows the browser and Node globals each file runs with', async () => {
  const eslint = new ESLint({ cwd: root });
  const undefinedNames = async (code, filePath) => (await eslint.lintText(code, { filePath }))[0].messages
    .filter(({ ruleId }) => ruleId === 'no-undef');

  assert.deepEqual(await undefinedNames('export const a = [document, window];\n', 'src/javascripts/probe.js'), []);
  assert.deepEqual(await undefinedNames('export const a = [process, Buffer];\n', 'test/probe.test.js'), []);
  // Node code with callbacks that page.evaluate runs in Chromium.
  assert.deepEqual(await undefinedNames('export const a = [process, document, window];\n', 'scripts/verify-browser.mjs'), []);
  assert.equal((await undefinedNames('export const a = process;\n', 'src/javascripts/probe.js')).length, 1);
  assert.equal((await undefinedNames('export const a = archonUndefinedName;\n', 'src/javascripts/probe.js')).length, 1);
});

test('each baselined ESLint finding still exists', async () => {
  const baseline = JSON.parse(await read('.spiderweb/verify-baseline.json'));
  const eslint = new ESLint({ cwd: root });

  // Spiderweb reports new findings as warnings. Only check for stale exemptions here.
  for (const { rule, path, detail } of baseline.violations) {
    if (rule !== 'eslint') continue;
    const [result] = await eslint.lintFiles([path]);
    assert.ok(result.messages.some(({ ruleId, message }) => `${ruleId}: ${message}` === detail),
      `Stale ESLint baseline entry in ${path}: ${detail}`);
  }
});
