import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const baseline = JSON.parse(readFileSync(join(root, '.spiderweb/verify-baseline.json'), 'utf8'));
const tracked = new Set(execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean));

// Every file under dir, as a path relative to base.
const files = (dir, base = dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name), base) : [relative(base, join(dir, entry.name))]);

test('the Spiderweb baseline keeps its schema', () => {
  assert.equal(baseline.version, 1);
  assert.ok(Array.isArray(baseline.violations));
  for(const violation of baseline.violations)
    assert.deepEqual(Object.keys(violation), ['rule', 'path', 'subject', 'detail']);
});

test('graph findings name a symbol within their path', () => {
  for(const violation of baseline.violations.filter(({ rule }) => rule !== 'eslint'))
    assert.ok(violation.subject.startsWith(`${violation.path}#`), violation.subject);
});

test('ESLint findings name exactly their path and an ESLint rule', () => {
  for(const violation of baseline.violations.filter(({ rule }) => rule === 'eslint'))
  {
    assert.equal(violation.subject, violation.path);
    assert.match(violation.detail, /^[a-z-]+(\/[a-z-]+)?: /, violation.detail);
  }
});

test('every Spiderweb baseline path is a tracked source file', () => {
  for(const { path } of baseline.violations)
  {
    assert.ok(tracked.has(path), `${path} is tracked`);
    assert.ok(existsSync(join(root, path)), `${path} exists`);
  }
});

test('the baseline holds no findings for the removed dist/ or main_.js', () => {
  const stale = baseline.violations.filter(({ path }) => path.startsWith('dist/') || path === 'src/javascripts/main_.js');
  assert.deepEqual(stale, []);
});

test('a build adds no baselined or tracked paths', async () => {
  // dist/ is ignored, so a local build never becomes tracked source.
  execFileSync('git', ['check-ignore', '-q', 'dist/assets/index.js'], { cwd: root });

  const outDir = mkdtempSync(join(tmpdir(), 'jumbler-baseline-'));
  try
  {
    await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
    const built = files(outDir).map(path => `dist/${path}`);
    assert.ok(built.some(path => path.startsWith('dist/assets/')), 'build has assets');
    const paths = new Set(baseline.violations.map(({ path }) => path));
    for(const path of built)
    {
      assert.ok(!paths.has(path), `${path} is not in the baseline`);
      assert.ok(!tracked.has(path), `${path} is not tracked`);
    }
  }
  finally
  {
    rmSync(outDir, { recursive: true, force: true });
  }
});
