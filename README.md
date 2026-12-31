# jumbler

Jumbler is a browser image puzzle, live at <https://jumbler.calypsogrammar.com/>. The `main` branch is the canonical source: `index.html` is the page, `src/` holds its scripts and styles, and `favicon.ico` is the site icon. Icons are inline SVG in `src/javascripts/svg.js`.

## Controls

Puzzle interaction uses Pointer Events for mouse, touch, and pen input.

The puzzle canvas is also keyboard-operable. Tab to it, then use the arrow keys to move the tile cursor (Home and End jump to the start or end of the row). Press Enter or Space to select a tile, move to another tile, and press Enter or Space again to swap them. Escape cancels a selection. Each move, selection, and swap is announced through a polite status region, which also announces the completion percentage when a swap changes it and says when the puzzle is complete. The tile cursor only appears when the canvas has keyboard focus. Settings open and close with one persistent toggle, so focus stays put. Focusing the canvas closes the settings panel, which would otherwise cover the puzzle. Focus outlines use a colour that contrasts at least 3:1 with the light and dark theme backgrounds. Client coordinates are converted to canvas-local coordinates without page scroll offsets; interactions outside the canvas are ignored before fragment lookup or swapping.

Columns run horizontally and rows run vertically. Tile indices are row-major: `index = row * columns + column`, starting at the top left. When canvas dimensions do not divide evenly, every pixel belongs to exactly one tile; tiles at the edges may differ by one pixel.

Puzzle scaling is supported from 10% through 200% in 10% steps. The controls stop at those limits. Resizes are also rejected if a tile would be smaller than one canvas pixel, either canvas side would exceed 4,096 pixels, the canvas would exceed 4,194,304 pixels, either grid axis would exceed 32 tiles, or the grid would exceed 256 tiles in total. A rejected resize leaves the current scale and puzzle state unchanged.

Imports accept PNG, JPEG, WebP, and GIF files up to 10 MiB each. A selection may contain at most 8 files and 20 MiB, and the library holds at most 8 images and 16,777,216 decoded pixels. Each image must decode to no more than 4,096 pixels on either side and 8,388,608 pixels total. Invalid selections leave the current library and puzzle intact.

## Development

Install dependencies with `npm ci`. Run `npm run dev` to start the Vite development server at <http://localhost:5173/>. Run `npm test` for the puzzle interaction, scaling and production build tests, and `npm run build` for the production build in `dist/`, which `npm run preview` serves. `npm start` is kept as an alias for `npm run build`; nothing in this repository calls it. The build's base is `/`, matching the root of the live site. `dist/` is generated output and is not committed.

### Browser verification

`npm test` runs the Node unit tests and then `scripts/verify-browser.mjs`, which starts Vite and drives real Chromium through Playwright. Playwright is not a project dependency: the script imports the host's global install from `/usr/local/lib/node_modules/playwright/index.mjs` and uses the Chromium build in `/usr/local/share/ms-playwright` (`PLAYWRIGHT_BROWSERS_PATH`), as Archon's verify environment provides. To run it elsewhere, install Playwright globally there with `npm install --global playwright`, and install Chromium to that path with `PLAYWRIGHT_BROWSERS_PATH=/usr/local/share/ms-playwright npx playwright install chromium`. The browser checks cover image import limits, plus accessible names, roles and state taken from Playwright's accessibility snapshot, tab order, focus visibility, and keyboard play. They also run an axe-core scan (WCAG 2.0–2.2 A/AA and best-practice rules) with settings open, with a jumbled puzzle in play and with the puzzle completed and its message shown. The script injects `node_modules/axe-core/axe.min.js` into the page, so no download happens at run time, prints every violation's rule ID, impact and selectors, and fails on any serious or critical violation; moderate and minor results are reported but do not fail. The exception is the moderate `landmark-one-main`, `page-has-heading-one` and `region` rules (CAL-4431): the page has one `<main>` with a visually hidden `<h1>`, holding the board, the puzzle help and both puzzle messages, and each scan fails if these rules report anything. Because the browser checks run only on the host, this gate applies in Archon's verify and local `npm test`, not in GitHub CI. An automated scan does not replace a manual screen reader and keyboard review.

## Dependencies

Alpine.js is the only runtime dependency, bundled into the page. Vite, Tailwind CSS, PostCSS and Autoprefixer only build the site, axe-core (pinned exactly) is used only by the browser checks, and ESLint, `@eslint/js` and `globals` (pinned exactly) are used only by the lint check, so they are devDependencies; `npm ci` installs them as well, which the build and the deploy need. Tailwind runs as a PostCSS plugin inside Vite (`postcss.config.cjs`), so there is no separate PostCSS CLI.

### Known advisories

Spiderweb's release audit (`.spiderweb/verify.json`) runs `npm audit --omit=dev`, which covers only the runtime packages (Alpine.js and its `@vue/*` dependencies) and reports none. The build tools are not covered by it, and `npm audit` on the full tree reports these outstanding advisories (checked 2026-12-28). All of them are build-only: they run during `npm run dev`, `npm run build` and the deploy build, and none of their code ships in `dist/`. The upgrades belong to CAL-4144, CAL-4147 and CAL-4148 and are not made here.

| Package | Installed | Pulled in by | Severity | Advisories |
| --- | --- | --- | --- | --- |
| vite | 4.1.4 | direct | critical | GHSA-c24v-8rfc-w8vw, GHSA-8jhw-289h-jh2g, GHSA-353f-5xf4-qw67, GHSA-64vr-g452-qvp3, GHSA-9cwx-2883-4wfx, GHSA-vg6x-rcgg-rjx6, GHSA-x574-m823-4x7w, GHSA-356w-63v5-8wf4, GHSA-859w-5945-r5v3, GHSA-xcj6-pq6g-qj4x, GHSA-g4jq-h2w9-997c, GHSA-jqfw-vq24-v9c3, GHSA-4r4m-qw57-chr8, GHSA-4w7w-66w2-5vf9, GHSA-c27g-q93r-2cwf, GHSA-v6wh-96g9-6wx3, GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw, GHSA-587h-7wmj-h5pm, GHSA-9jrq-w75r-8gcw, GHSA-rq7h-c2jc-7f22, GHSA-fx2h-pf6j-xcff, GHSA-p4f5-76q4-ffq7 |
| rollup | 3.17.3 | vite | high | GHSA-gcx4-mw62-g8wm, GHSA-mw96-cpmx-2vgc |
| esbuild | 0.16.17 | vite | moderate | GHSA-67mh-4wv8-2f99 |
| postcss | 8.4.21 | direct | high | GHSA-7fh5-64p2-3v2j, GHSA-qx2v-qp2m-jg93, GHSA-6g55-p6wh-862q, GHSA-fxqj-rqcc-2cmp, GHSA-r28c-9q8g-f849 |
| nanoid | 3.3.4 | postcss | high | GHSA-mwcw-c2x4-8c55, GHSA-28wg-ghj8-5hjv, GHSA-2v37-7h3g-55p8, GHSA-xwg4-73v4-xw9w |
| source-map-js | 1.0.2 | postcss | high | GHSA-68fv-2mgg-jv7q |
| browserslist | 4.21.5 | autoprefixer | high | GHSA-c83g-rgw3-j3cx, GHSA-73wf-gq98-2v4g |
| braces | 3.0.2 | tailwindcss | high | GHSA-grv7-fg5c-xmjg |
| picomatch | 2.3.1 | tailwindcss | high | GHSA-3v7f-55p6-f55p, GHSA-c2c7-rcm5-vvqj |
| micromatch | 4.0.5 | tailwindcss | moderate | GHSA-952p-6rrq-rcjv |
| postcss-selector-parser | 6.0.11 | tailwindcss | moderate | GHSA-rj75-hqrm-r3gf, GHSA-67xj-gfww-g738 |
| yaml | 1.10.2 | tailwindcss | moderate | GHSA-48c2-rrv3-qjmp |

npm also flags the direct `autoprefixer` dependency through `browserslist` and `postcss`. Run `npm audit` to see the current list.

### Tooling for later checks

Checked 2026-12-28 for the axe-core checks (CAL-2595), ESLint through Spiderweb (CAL-2568) and the Spiderweb clean-up (CAL-2600), on 2026-12-29 for the ESLint dependencies (CAL-4432), and on 2026-12-30 when CAL-2568 turned the lint check on.

- axe-core 4.14.1 is installed as an exact-pinned local devDependency (`npm install --ignore-scripts --save-dev --save-exact axe-core@4.14.1`). ESLint 10.17.0, `@eslint/js` 10.0.1 and `globals` 17.15.1 (each the latest) are installed as exact-pinned local devDependencies (`npm install --ignore-scripts --save-dev --save-exact eslint@10.17.0 @eslint/js@10.0.1 globals@17.15.1`); they add no `npm audit` advisories, and `npm ci` installs exactly these versions from the lockfile. `eslint.config.js` is a flat config with `js.configs.recommended`: browser globals for `src/`, Node globals for the tests and config files, and both for `scripts/verify-browser.mjs`, whose `page.evaluate` and `waitForFunction` callbacks run in Chromium. It ignores the generated `dist/`. Run it with `npx eslint .`; there is no npm script for it. There is no TypeScript check, as the project has no `tsconfig.json`. ESLint 10 and `@eslint/js` 10 need Node `^20.19.0 || ^22.13.0 || >=24`; CI uses Node 22 and the Archon host has Node 26.
- The MSI host has Spiderweb 1.1.0 (`/usr/local/bin/spiderweb`, c943c6a13093). The agent sandbox may not expose that path. `.spiderweb/verify.json` lists the `javascript` and `secrets` presets, preserves the release-only npm audit and runs the local ESLint (`npx eslint . --format json`) at warning severity.
- For CAL-2568 the pinned CLI regenerated `.spiderweb/verify-baseline.json` with `spiderweb refresh . && spiderweb verify . --stage merge --update-baseline`. The single reviewed exemption is `preserve-caught-error` in `src/javascripts/puzzle-scaling.js`. ESLint identifies findings by relative path and graph rules use `path#symbol`. The tests check for stale exemptions and require tracked source paths. A temporary undefined name on the exempted path produced a new `no-undef` warning and the tests still passed. Removing the example restored a clean verification result.

Unavailable tooling:

- axe-core is not installed on the host globally; the browser checks use the project's own copy in `node_modules/axe-core`.
- The host's global ESLint (`/usr/bin/eslint`, the Debian package) is v6.4.0, too old for flat config, so ESLint checks use the project's pinned local copy (`npx eslint`, after `npm ci`).
- The Archon agent sandbox's default npm cache (`~/.npm/_cacache`) is read-only, so registry commands there need `--cache "$TMPDIR/npm-cache"`.

## Checks

CI (`.github/workflows/ci.yml`) runs on pull requests and when started by hand (Actions → **CI** → Run workflow, on any branch); it does not run again on the push to `main`. Its `build` job runs `npm ci`, the Node unit tests (`node --test`) and `npm run build`. The browser check in `npm test` needs the host's global Playwright and Chromium, so it runs only where those are installed: in Archon's verify and locally, not in CI. Archon's own pull requests (`archon/` branches) skip the CI job; Archon's verify runs `npm test` and `npm run build` on its host and posts the `build` status for them, and Spiderweb checks each pushed commit. Pull requests are merged by hand.

The `build` status that Archon posts on its branches is a commit status, not a GitHub Actions check run. It can satisfy pull request review, but it is not a successful `build` check run, so the deploy does not accept it. A commit that has only Archon's status, such as the merge of an Archon pull request, needs CI run by hand on `main` before release; [Deployment](#deployment) gives the steps.

## Deployment

The site is published to Cloudflare Pages at <https://jumbler.calypsogrammar.com/> by hand only; merging to `main` does not publish. `.github/workflows/deploy.yml` uses the shared Cloudflare Pages deploy in `calypsoGrammar/deploy-workflows` (`@v1`): from a commit on `main` whose `build` check passed, it builds a fresh `dist/` with `npm ci` and `npm run build -- --base=/` (the same root base as `vite.config.js`) and uploads it. The repository needs the `CLOUDFLARE_API_TOKEN` secret and the `CLOUDFLARE_ACCOUNT_ID` variable.

Only a `build` check run (the CI job) counts, and its latest run must have completed with success. A commit status named `build`, such as the one Archon's verify posts, does not.

The check run may also come from a commit with the identical Git tree: a merge commit's second parent, or the head of the pull request whose `merge_commit_sha` is that commit. The pull request is looked up through the pulls API only where the token may read pull requests, and `deploy.yml` does not grant `pull-requests: read`. Squash and rebase merges have no second parent.

Run CI by hand before releasing when neither the commit nor such a commit has a passing `build` check run, as with merges of Archon's pull requests, where CI's `build` job is skipped. Otherwise the deploy refuses the commit. To release:

1. Note the full SHA of the `main` commit to release.
2. Run CI on it by hand: Actions → **CI** → Run workflow, branch `main`. A run started by hand tests the head of the branch, so check that the run's commit is that SHA; if `main` has moved on, release the new head instead and start again from step 1.
3. Wait until the `build` job succeeds, and confirm on the commit's page (or `gh api repos/calypsoGrammar/jumbler/commits/<sha>/check-runs`) that `build` passed on that SHA.
4. Dry run: Actions → **deploy** → Run workflow with **Dry run** ticked (the default) and `ref` set to the SHA. It builds and checks without publishing.
5. When the dry run succeeds, run it again with **Dry run** unticked to publish.

The live site is served from the root, as is Archon's preview (`WORKFLOW.md`, built with `--base=/` and served at `/`); `npm run build` followed by `npm run preview` shows the same build locally.

To roll back, run the same workflow with an earlier commit as `ref`, or tick **rollback** to publish the `stable` tag (maintained by `stable.yml`); a rollback holds later deploys until cleared (Actions → stable → Run workflow → `clear-hold`).
