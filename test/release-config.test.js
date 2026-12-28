import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

// The top-level `on:` block of a workflow, up to the next top-level key.
const triggers = workflow => workflow.match(/^on:\n((?:[ #].*\n|\n)*)/m)[1];
const triggerNames = workflow => Array.from(triggers(workflow).matchAll(/^ {2}(\w+):/gm), match => match[1]);

test('CI runs on pull requests and by hand only, and skips Archon branches unless started by hand', async () => {
  const ci = await read('.github/workflows/ci.yml');

  assert.deepEqual(triggerNames(ci), ['pull_request', 'workflow_dispatch']);
  assert.match(ci, /^ {2}build:$/m);
  assert.match(ci, /if: github\.event_name == 'workflow_dispatch' \|\| !startsWith\(github\.head_ref \|\| github\.ref_name, 'archon\/'\)/);
  assert.match(ci, /^permissions:\n {2}contents: read$/m);
});

test('deploy is manual, a dry run by default, gated on the build check and built for the site root', async () => {
  const deploy = await read('.github/workflows/deploy.yml');

  assert.deepEqual(triggerNames(deploy), ['workflow_dispatch']);
  assert.match(deploy, /uses: calypsoGrammar\/deploy-workflows\/\.github\/workflows\/cloudflare-pages\.yml@v1/);
  assert.match(deploy, /dry_run:\n(?: {8}.*\n)*? {8}default: true/);
  assert.match(deploy, /required_checks: \|\n {8}build\n/);
  assert.match(deploy, /npm run build -- --base=\//);
  assert.match(await read('vite.config.js'), /base: '\/'/);
});

test('Archon merges by hand and previews the root build', async () => {
  const workflow = await read('WORKFLOW.md');

  assert.match(workflow, /merge:\n(?: {4}#.*\n)* {4}policy: manual/);
  assert.match(workflow, /npx vite build --base=\/ --outDir node_modules\/\.preview-dist/);
  assert.match(workflow, /routes:\n {6}- \{ name: home, path: \/ \}/);
});

test('release guidance no longer mentions a committed dist/ or another base path', async () => {
  for(const path of ['README.md', 'WORKFLOW.md', '.github/workflows/ci.yml', '.github/workflows/deploy.yml'])
  {
    const text = await read(path);
    assert.doesNotMatch(text, /committed dist|GitHub Pages path|old base/i, path);
  }

  const readme = await read('README.md');
  assert.match(readme, /Actions → \*\*CI\*\* → Run workflow, branch `main`/);
  assert.match(readme, /`build` passed on that SHA/);
  assert.match(readme, /\*\*Dry run\*\* ticked/);
});
