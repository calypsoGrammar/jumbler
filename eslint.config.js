import js from '@eslint/js';
import globals from 'globals';

export default [
  // Generated output: a local `npm run build` writes dist/, which flat config does not ignore by default.
  { ignores: ['dist/', 'dist-ssr/'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['test/**/*.js', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    // Runs in Node, but the callbacks it passes to page.evaluate and waitForFunction run in Chromium.
    files: ['scripts/verify-browser.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
];
