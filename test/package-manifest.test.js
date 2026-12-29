import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('only Alpine ships at runtime; the build tools are devDependencies', async () => {
  const manifest = JSON.parse(await read('package.json'));

  assert.deepEqual(Object.keys(manifest.dependencies), ['alpinejs']);
  assert.deepEqual(Object.keys(manifest.devDependencies).sort(), ['@eslint/js', 'autoprefixer', 'axe-core', 'eslint', 'globals', 'postcss', 'tailwindcss', 'vite']);
});

test('the lockfile matches the manifest and no longer holds postcss-cli', async () => {
  const manifest = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  const root = lock.packages[''];

  assert.deepEqual(root.dependencies, manifest.dependencies);
  assert.deepEqual(root.devDependencies, manifest.devDependencies);
  assert.equal(lock.packages['node_modules/postcss-cli'], undefined);
  assert.equal(lock.packages['node_modules/alpinejs'].dev, undefined);
  for(const name of Object.keys(manifest.devDependencies))
    assert.equal(lock.packages[`node_modules/${name}`].dev, true, name);
});

test('the README records advisories for the locked build-tool versions and what the release audit covers', async () => {
  const readme = await read('README.md');
  const lock = JSON.parse(await read('package-lock.json'));
  const rules = JSON.parse(await read('.spiderweb/verify.json'));
  const advisories = readme.match(/^### Known advisories\n([\s\S]*?)^### /m)[1];

  const audit = rules.tools.find(tool => tool.id === 'npm-audit');
  assert.ok(audit.command.includes('--omit=dev'));
  assert.match(advisories, /`npm audit --omit=dev`/);
  for(const name of ['vite', 'rollup', 'esbuild', 'postcss', 'nanoid', 'source-map-js', 'browserslist', 'braces', 'picomatch', 'micromatch', 'postcss-selector-parser', 'yaml'])
  {
    const row = advisories.match(new RegExp(`^\\| ${name} \\| ([^ ]+) \\|`, 'm'));
    assert.ok(row, name);
    const versions = Object.entries(lock.packages).filter(([path]) => path.endsWith(`node_modules/${name}`)).map(([, entry]) => entry.version);
    assert.ok(versions.includes(row[1]), name);
  }
  assert.match(readme, /^Unavailable tooling:$/m);
});

test('ESLint and its config packages are pinned exactly in the manifest and lockfile', async () => {
  const manifest = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));

  for(const name of ['eslint', '@eslint/js', 'globals'])
  {
    assert.match(manifest.devDependencies[name], /^\d+\.\d+\.\d+$/, name);
    assert.equal(lock.packages[`node_modules/${name}`].version, manifest.devDependencies[name], name);
  }
});

test('`npm start` stays a documented alias for the build', async () => {
  const manifest = JSON.parse(await read('package.json'));

  assert.equal(manifest.scripts.start, 'npm run build');
  assert.equal(manifest.scripts.build, 'vite build');
  assert.match(await read('README.md'), /`npm start` is kept as an alias for `npm run build`/);
});
