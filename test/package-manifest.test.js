import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('only Alpine ships at runtime; the build tools are devDependencies', async () => {
  const manifest = JSON.parse(await read('package.json'));

  assert.deepEqual(Object.keys(manifest.dependencies), ['alpinejs']);
  assert.deepEqual(Object.keys(manifest.devDependencies).sort(), ['autoprefixer', 'postcss', 'tailwindcss', 'vite']);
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

test('`npm start` stays a documented alias for the build', async () => {
  const manifest = JSON.parse(await read('package.json'));

  assert.equal(manifest.scripts.start, 'npm run build');
  assert.equal(manifest.scripts.build, 'vite build');
  assert.match(await read('README.md'), /`npm start` is kept as an alias for `npm run build`/);
});
