import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');

// The body of a `## ` section, up to the next `## ` heading or the end of the file.
const section = title => readme.match(new RegExp(`^## ${title}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm'))[1];

test('the README keeps controls, development, dependencies, checks and deployment as separate sections', () => {
  const headings = Array.from(readme.matchAll(/^## (.+)$/gm), match => match[1]);

  assert.deepEqual(headings, ['Controls', 'Development', 'Dependencies', 'Checks', 'Deployment']);
});

test('puzzle controls are documented under Controls, not Dependencies', () => {
  const controls = section('Controls');
  const dependencies = section('Dependencies');

  for(const text of ['Pointer Events', 'keyboard-operable', 'Tile indices are row-major', 'Puzzle scaling is supported', 'Imports accept'])
  {
    assert.ok(controls.includes(text), text);
    assert.ok(!dependencies.includes(text), text);
  }
});

test('browser verification is documented under Development, not Dependencies', () => {
  const development = section('Development');

  assert.match(development, /Install dependencies with `npm ci`/);
  assert.match(development, /^### Browser verification$/m);
  assert.match(development, /`scripts\/verify-browser\.mjs`/);
  assert.match(development, /\/usr\/local\/lib\/node_modules\/playwright\/index\.mjs/);
  assert.match(development, /PLAYWRIGHT_BROWSERS_PATH=\/usr\/local\/share\/ms-playwright npx playwright install chromium/);
  assert.doesNotMatch(section('Dependencies'), /verify-browser\.mjs`, which starts Vite/);
});

test('release steps stay under Deployment', () => {
  const deployment = section('Deployment');

  assert.match(deployment, /To release:\n\n1\. /);
  assert.match(deployment, /To roll back/);
});
