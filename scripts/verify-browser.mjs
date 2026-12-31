import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { deflateSync } from 'node:zlib';
import { imageDimensions } from '../src/javascripts/image-dimensions.js';

process.env.PLAYWRIGHT_BROWSERS_PATH = '/usr/local/share/ms-playwright';
const { chromium } = await import('/usr/local/lib/node_modules/playwright/index.mjs');

const port = 4175;
const url = `http://127.0.0.1:${port}/`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: new URL('..', import.meta.url),
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
for(const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverLog += chunk.toString(); });
let browser;

async function waitForServer()
{
  for(let attempt = 0; attempt < 80; attempt++)
  {
    if(server.exitCode !== null) throw new Error(`Vite exited with code ${server.exitCode}:\n${serverLog}`);
    try
    {
      const response = await fetch(url, { signal: AbortSignal.timeout(500) });
      if(response.ok) return;
    }
    catch { /* Vite is still starting. */ }
    await delay(100);
  }
  throw new Error(`Vite did not become healthy:\n${serverLog}`);
}

async function fixture(page, width = 64, height = 64, color = '#3166b1')
{
  const dataUrl = await page.evaluate(([w, h, fill]) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext('2d');
    context.fillStyle = fill;
    context.fillRect(0, 0, w, h);
    return canvas.toDataURL('image/png');
  }, [width, height, color]);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

function crc32(bytes)
{
  let crc = 0xffffffff;
  for(const byte of bytes)
  {
    crc ^= byte;
    for(let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(name, data)
{
  const type = Buffer.from(name);
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  type.copy(result, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, 8 + data.length)), 8 + data.length);
  return result;
}

function grayscalePng(width, height, imageData)
{
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header), pngChunk('IDAT', imageData), pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function oversizedCompressedPng()
{
  const width = 8192;
  const height = 8192;
  // Eight-bit grayscale; zero-filled scanlines compress well.
  const pixels = Buffer.alloc((width + 1) * height);
  const compressed = deflateSync(pixels);
  const png = grayscalePng(width, height, compressed);
  assert.ok(png.length < 10 * 1024 * 1024);
  return png;
}

function corruptDecodedPng()
{
  // Readable IHDR dimensions pass the app's parser. An invalid grayscale bit
  // depth and critical-chunk CRC force Chromium's PNG decoder to reject the
  // file instead of showing a partially decoded blank image.
  const png = grayscalePng(64, 64, Buffer.from([0, 1, 2, 3, 4]));
  png[24] = 3; // Grayscale PNG only permits bit depths 1, 2, 4, 8, or 16.
  png[29] ^= 0xff; // First byte of the IHDR CRC, after its 13 data bytes.
  assert.deepEqual(imageDimensions(Uint8Array.from(png).buffer, 'image/png'), { width: 64, height: 64 });
  return png;
}

async function loadSelectedFiles(page)
{
  await page.locator('#LOAD').click();
  await page.waitForFunction(() => !window.jumbler.importing, { timeout: 10000 });
  return page.locator('#STATUS').textContent();
}

async function importFiles(page, files)
{
  await page.locator('#IMPORT').setInputFiles(files);
  return loadSelectedFiles(page);
}

// Names the step that failed, so a timeout says whether it was the file attachment
// or the page's response. Fixture write errors already name their path.
async function step(name, action)
{
  try { return await action(); }
  catch(error) { throw new Error(`${name} failed`, { cause: error }); }
}

// Writes zero-filled PNG-named files of the given byte counts to a new temporary
// directory and passes their paths to use, removing the directory even if use throws.
async function withSizedFiles(files, use)
{
  const directory = await mkdtemp(join(tmpdir(), 'jumbler-verify-'));
  try
  {
    const paths = [];
    for(const { name, bytes } of files)
    {
      const path = join(directory, name);
      await writeFile(path, Buffer.alloc(bytes));
      paths.push(path);
    }
    return await use(paths);
  }
  finally
  {
    await rm(directory, { recursive: true, force: true });
  }
}

async function assertPriorPuzzle(page)
{
  assert.equal(await page.evaluate(() => {
    const puzzle = window.jumbler;
    const canvas = document.getElementById('CANVAS');
    return puzzle.current_img === window.__prior.image && puzzle.fragments === window.__prior.fragments &&
      canvas.width === window.__prior.width && canvas.height === window.__prior.height;
  }), true);
}

// Byte-limit files are attached by path so Chromium reads them from disk. As buffers
// they cross into the page as base64, which on a busy host can outlast the timeout
// before the app validates them.
async function rejectOversizedFiles(page, label, files, message)
{
  await withSizedFiles(files, async paths => {
    await step(`${label}: attaching files`, async () => {
      await page.locator('#IMPORT').setInputFiles(paths);
      assert.deepEqual(await page.evaluate(() => Array.from(document.getElementById('IMPORT').files,
        file => ({ name: file.name, type: file.type, size: file.size }))),
      files.map(({ name, bytes }) => ({ name, type: 'image/png', size: bytes })));
    });
    const status = await step(`${label}: loading files`, () => loadSelectedFiles(page));
    assert.match(status, message);
    assert.deepEqual(await page.locator('#UPLOADED option').allTextContents(), ['valid.png']);
    assert.equal(await page.locator('#PLAY').isEnabled(), true);
    await assertPriorPuzzle(page);
  });
}

function luminance(color)
{
  const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first, second)
{
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

async function focusRing(page)
{
  return page.evaluate(() => {
    const element = document.activeElement;
    const style = getComputedStyle(element);
    return {
      id: element.id,
      focusVisible: element.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth),
      outlineColor: style.outlineColor,
      background: getComputedStyle(document.getElementById('NAV')).backgroundColor,
    };
  });
}

async function assertVisibleFocus(page, id)
{
  const ring = await focusRing(page);
  assert.equal(ring.id, id);
  assert.equal(ring.focusVisible, true, `${id} matches :focus-visible`);
  assert.equal(ring.outlineStyle, 'solid');
  assert.ok(ring.outlineWidth >= 2, `${id} focus outline is at least 2px`);
  assert.ok(contrast(ring.outlineColor, ring.background) >= 3,
    `${id} focus outline ${ring.outlineColor} contrasts with ${ring.background}`);
}

// Reads the rendered screenshot, not computed style, so a clipped or covered
// outline fails. Samples a one-pixel strip 4px outside each edge, inside the
// 3px outline drawn 2px from the element.
async function assertRenderedFocusRing(page, selector)
{
  const box = await page.locator(selector).boundingBox();
  const ring = (await focusRing(page)).outlineColor.match(/[\d.]+/g).slice(0, 3).map(Number);
  const middleX = Math.round(box.x + box.width / 2) - 10;
  const middleY = Math.round(box.y + box.height / 2) - 10;
  const edges = {
    top: { x: middleX, y: Math.floor(box.y) - 4, width: 20, height: 1 },
    bottom: { x: middleX, y: Math.ceil(box.y + box.height) + 3, width: 20, height: 1 },
    left: { x: Math.floor(box.x) - 4, y: middleY, width: 1, height: 20 },
    right: { x: Math.ceil(box.x + box.width) + 3, y: middleY, width: 1, height: 20 },
  };
  for(const [edge, clip] of Object.entries(edges))
  {
    const png = await page.screenshot({ clip });
    const pixels = await page.evaluate(async base64 => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return Array.from(context.getImageData(0, 0, image.width, image.height).data);
    }, png.toString('base64'));
    for(let offset = 0; offset < pixels.length; offset += 4)
    {
      const pixel = pixels.slice(offset, offset + 3);
      assert.ok(pixel.every((value, channel) => Math.abs(value - ring[channel]) <= 10),
        `${selector} focus ring is rendered on its ${edge} edge (pixel ${pixel}, ring ${ring})`);
    }
  }
}

// The focused canvas is on top at its centre, not covered by the settings panel.
async function assertCanvasUncovered(page)
{
  await page.locator('#MENU').waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: 'Settings', expanded: false }).count(), 1);
  assert.equal(await page.evaluate(() => {
    const rect = document.getElementById('CANVAS').getBoundingClientRect();
    return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.id;
  }), 'CANVAS');
}

// Alpine hides the closing panel on the next animation frame, so wait until it
// has left the tab order; until then Shift+Tab from the canvas lands in it.
async function reopenSettingsFromCanvas(page)
{
  assert.equal(await page.evaluate(() => document.activeElement.id), 'CANVAS');
  await assertCanvasUncovered(page);
  await page.keyboard.press('Shift+Tab');
  await assertVisibleFocus(page, 'MENU_TOGGLE');
  await page.keyboard.press('Enter');
  await page.locator('#MENU').waitFor({ state: 'visible' });
}

async function tabTo(page, id, limit = 20)
{
  for(let presses = 0; presses < limit; presses++)
  {
    await page.keyboard.press('Tab');
    if(await page.evaluate(() => document.activeElement.id) === id) return;
  }
  throw new Error(`Tab did not reach #${id}`);
}

async function canvasPixel(page, x, y)
{
  return page.evaluate(([px, py]) => Array.from(
    document.getElementById('CANVAS').getContext('2d').getImageData(px, py, 1, 1).data.slice(0, 3),
  ), [x, y]);
}

async function moveCursorTo(page, target)
{
  const columns = await page.evaluate(() => Number(window.jumbler.stored_columns));
  for(;;)
  {
    const cursor = await page.evaluate(() => window.jumbler.keyboardSession.cursor);
    if(cursor === target) return;
    const [row, column] = [Math.floor(cursor / columns), cursor % columns];
    const [targetRow, targetColumn] = [Math.floor(target / columns), target % columns];
    if(row !== targetRow) await page.keyboard.press(row < targetRow ? 'ArrowDown' : 'ArrowUp');
    else await page.keyboard.press(column < targetColumn ? 'ArrowRight' : 'ArrowLeft');
  }
}

async function pointerSwap(page, from, to)
{
  const box = await page.locator('#CANVAS').boundingBox();
  const [start, end] = await page.evaluate(([a, b]) => [a, b].map(index => {
    const tile = window.jumbler.fragments[index];
    return { x: tile.x + tile.width / 2, y: tile.y + tile.height / 2 };
  }), [from, to]);
  await page.mouse.move(box.x + start.x, box.y + start.y);
  await page.mouse.down();
  await page.mouse.move(box.x + end.x, box.y + end.y);
  await page.mouse.up();
}

async function solveByPointer(page)
{
  for(let target = 0; target < 16; target++)
  {
    const source = await page.evaluate(index => {
      const { fragments, original } = window.jumbler;
      return fragments.findIndex(tile => tile.frag === original[index].frag);
    }, target);
    if(source !== target) await pointerSwap(page, source, target);
  }
}

// Every text set on the polite status region, including repeats of the same text.
async function recordAnnouncements(page)
{
  await page.evaluate(() => {
    window.__announcements = [];
    new MutationObserver(() => window.__announcements.push(document.getElementById('PUZZLE_STATUS').textContent))
      .observe(document.getElementById('PUZZLE_STATUS'), { childList: true, characterData: true, subtree: true });
  });
}

async function completionAnnouncements(page)
{
  return page.evaluate(() => window.__announcements.filter(text => text.includes('Puzzle complete')).length);
}

// Runs axe-core from the project's node_modules in the page, reports every rule ID with its
// selectors, and fails on serious or critical violations.
async function axeScan(page, state)
{
  if(!await page.evaluate(() => Boolean(window.axe)))
    await page.addScriptTag({ path: new URL('../node_modules/axe-core/axe.min.js', import.meta.url).pathname });
  const { violations } = await page.evaluate(() => window.axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
  }));
  for(const violation of violations)
    console.log(`axe (${state}): ${violation.impact} ${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`);
  const blocking = violations.filter(violation => ['serious', 'critical'].includes(violation.impact));
  assert.deepEqual(blocking.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`), [],
    `no serious or critical axe violations with ${state}`);
  console.log(`Chromium: axe-core finds no serious or critical violations with ${state}`);
  return violations;
}

// The page has one main landmark and an h1, and the puzzle help and messages sit inside a
// landmark. These moderate rules are checked by name; others stay advisory.
async function assertLandmarks(page, state)
{
  const violations = await axeScan(page, state);
  assert.deepEqual(violations.map(violation => violation.id)
    .filter(id => ['landmark-one-main', 'page-has-heading-one', 'region'].includes(id)), [],
  `no landmark, heading or region findings with ${state}`);
  console.log(`Chromium: axe-core finds one main landmark, an h1 and no content outside landmarks with ${state}`);
}

async function verifyAccessibility(browser)
{
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const dialogs = [];
  page.on('dialog', dialog => {
    dialogs.push(dialog.type());
    dialog.accept();
  });
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.jumbler));

  // Accessible names, roles, and state in the rendered accessibility tree.
  const snapshot = await page.locator('body').ariaSnapshot();
  for(const line of [
    '- button "Show original image" [pressed]',
    '- button "Jumble tiles"',
    '- button "Decrease puzzle scale"',
    '- button "Increase puzzle scale"',
    '- button "Settings" [expanded]',
    '- spinbutton "rows"',
    '- spinbutton "columns"',
    '- button "Dark theme"',
    '- combobox "Current image"',
    '- button "play" [disabled]',
    '- group "import"',
    '- button "Select images"',
    '- button "Load selected images"',
    '- application "Jumbler puzzle"',
    '- main:',
    '- heading "Jumbler" [level=1]',
  ]) assert.ok(snapshot.includes(line), `accessibility snapshot includes ${line}:\n${snapshot}`);
  assert.doesNotMatch(snapshot, /- (button|spinbutton|combobox|textbox|application)(\s*\[[^\]]*\])*\s*(:|$)/m,
    `every control has an accessible name:\n${snapshot}`);
  assert.doesNotMatch(snapshot, /- img/, 'decorative icons are hidden from the accessibility tree');
  assert.equal(await page.locator('svg:not([aria-hidden="true"])').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Dark theme', pressed: false }).count(), 1);
  assert.equal(await page.locator('#MENU_TOGGLE').getAttribute('aria-controls'), 'MENU');
  assert.equal(await page.locator('#CANVAS').getAttribute('tabindex'), '0');
  assert.match(await page.evaluate(() => {
    const ids = document.getElementById('CANVAS').getAttribute('aria-describedby');
    return document.getElementById(ids).textContent;
  }), /arrow keys.*Enter or Space to select.*swap/s);
  assert.equal(await page.locator('#PUZZLE_STATUS[role="status"][aria-live="polite"]').count(), 1);
  assert.equal(await page.getByRole('main').count(), 1);
  assert.equal(await page.locator('h1').count(), 1);
  for(const id of ['BOARD', 'PUZZLE_HELP', 'PUZZLE_STATUS', 'PUZZLE_COMPLETE'])
    assert.equal(await page.locator(`main #${id}`).count(), 1, `#${id} is inside the main landmark`);
  console.log('Chromium: controls expose names, roles, pressed/expanded state, and hide decorative icons');
  assert.equal(await page.locator('#MENU').isVisible(), true);
  await assertLandmarks(page, 'settings open');

  // Tab order and a visible focus ring with 3:1 contrast in the light theme.
  const order = [];
  for(let presses = 0; presses < 12; presses++)
  {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => document.activeElement.id));
  }
  assert.deepEqual(order, [
    'ORIGINAL', 'JUMBLE', 'SCALE_DOWN', 'SCALE_UP', 'MENU_TOGGLE', 'ROWS', 'COLUMNS', 'THEME', 'UPLOADED',
    'SELECT', 'LOAD', 'CANVAS',
  ]);
  await assertCanvasUncovered(page);
  await reopenSettingsFromCanvas(page);
  await page.keyboard.press('Tab');
  await assertVisibleFocus(page, 'ROWS');

  await page.locator('#ORIGINAL').focus();
  await tabTo(page, 'MENU_TOGGLE');
  await assertVisibleFocus(page, 'MENU_TOGGLE');
  await page.keyboard.press('Enter');
  await page.locator('#MENU').waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: 'Settings', expanded: false }).count(), 1);
  await assertVisibleFocus(page, 'MENU_TOGGLE');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'CANVAS');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Space');
  await page.locator('#MENU').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: 'Settings', expanded: true }).count(), 1);
  await assertVisibleFocus(page, 'MENU_TOGGLE');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ROWS');
  console.log('Chromium: tab order is stable and focus stays on the settings toggle as it collapses and expands');

  // The theme toggle keeps focus and the ring keeps its contrast in the dark theme.
  await tabTo(page, 'THEME');
  await page.keyboard.press('Enter');
  assert.equal(await page.getByRole('button', { name: 'Dark theme', pressed: true }).count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await assertVisibleFocus(page, 'THEME');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await assertVisibleFocus(page, 'ROWS');
  await tabTo(page, 'THEME');
  await page.keyboard.press('Space');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await assertVisibleFocus(page, 'THEME');
  console.log('Chromium: focus ring contrasts in light and dark themes and theme toggling keeps focus');

  // Tabbing from open settings to the empty canvas closes them and shows its whole focus ring.
  assert.equal(await page.locator('#MENU').isVisible(), true);
  await tabTo(page, 'CANVAS');
  await assertVisibleFocus(page, 'CANVAS');
  await assertCanvasUncovered(page);
  await assertRenderedFocusRing(page, '#CANVAS');
  await reopenSettingsFromCanvas(page);
  console.log('Chromium: focusing the empty canvas closes settings and its focus ring is rendered on every edge');

  // Keyboard-only play: import, play, focus the canvas, select and swap tiles.
  await page.locator('#CANVAS').focus();
  await page.keyboard.press('ArrowRight');
  assert.match(await page.locator('#PUZZLE_STATUS').textContent(), /^No puzzle yet/);
  await reopenSettingsFromCanvas(page);
  await page.locator('#IMPORT').setInputFiles([{ name: 'keyboard.png', mimeType: 'image/png', buffer: await fixture(page, 256, 256) }]);
  await tabTo(page, 'LOAD');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !window.jumbler.importing && !document.getElementById('PLAY').disabled);
  await page.locator('#UPLOADED').focus();
  await tabTo(page, 'PLAY');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.jumbler.fragments.length), 16);
  assert.match(await page.locator('#PUZZLE_STATUS').textContent(), /Puzzle ready/);

  const blue = [49, 102, 177];
  assert.deepEqual(await canvasPixel(page, 1, 1), blue);
  assert.equal(await page.locator('#MENU').isVisible(), true);
  await tabTo(page, 'CANVAS');
  await assertVisibleFocus(page, 'CANVAS');
  await assertCanvasUncovered(page);
  await assertRenderedFocusRing(page, '#CANVAS');
  assert.deepEqual(await canvasPixel(page, 1, 1), [0, 0, 0], 'the virtual cursor is drawn on the focused canvas');
  assert.deepEqual(await canvasPixel(page, 19, 19), blue);

  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#PUZZLE_STATUS').textContent(), 'row 1, column 2.');
  const tile1 = await page.evaluate(() => window.jumbler.fragments[1]);
  assert.deepEqual(await canvasPixel(page, tile1.x + 1, tile1.y + 1), [0, 0, 0]);
  assert.deepEqual(await canvasPixel(page, 1, 1), blue, 'the cursor moves off the first tile');
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'arrow keys do not scroll the page');

  await page.keyboard.press('Enter');
  assert.match(await page.locator('#PUZZLE_STATUS').textContent(), /Showing the original image/);
  assert.equal(await page.evaluate(() => window.jumbler.keyboardSession.selected), null);

  await page.locator('#ORIGINAL').click();
  assert.equal(await page.getByRole('button', { name: 'Show original image', pressed: false }).count(), 1);
  await page.locator('#CANVAS').focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  assert.match(await page.locator('#PUZZLE_STATUS').textContent(), /^Selected row 1, column 1\./);
  assert.notDeepEqual(await canvasPixel(page, 19, 19), blue, 'the selected tile is highlighted');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#PUZZLE_STATUS').textContent(),
    'Swapped row 1, column 1 with row 2, column 2. 87% complete.');
  assert.equal(await page.locator('#COMPLETED').textContent(), '87%');
  assert.equal(await page.evaluate(() => {
    const { fragments, original } = window.jumbler;
    return fragments[0].frag === original[5].frag && fragments[5].frag === original[0].frag;
  }), true);

  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#PUZZLE_STATUS').textContent(), 'Selection cancelled.');
  assert.equal(await page.evaluate(() => window.jumbler.keyboardSession.selected), null);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#PUZZLE_STATUS').textContent(), 'Deselected row 2, column 2.');
  console.log('Chromium: keyboard selects, swaps, cancels, and deselects tiles with a drawn cursor and status');

  // Pointer swaps still work alongside the keyboard.
  assert.equal(await page.locator('#MENU').isHidden(), true);
  const box = await page.locator('#CANVAS').boundingBox();
  const [first, second] = await page.evaluate(() => window.jumbler.fragments.slice(0, 2).map(tile => ({
    x: tile.x + tile.width / 2, y: tile.y + tile.height / 2,
  })));
  await page.mouse.move(box.x + first.x, box.y + first.y);
  await page.mouse.down();
  await page.mouse.move(box.x + second.x, box.y + second.y);
  await page.mouse.up();
  assert.equal(await page.evaluate(() => {
    const { fragments, original } = window.jumbler;
    return fragments[0].frag === original[1].frag && fragments[1].frag === original[5].frag;
  }), true);
  assert.deepEqual(await canvasPixel(page, 1, 1), blue, 'a pointer swap does not draw the keyboard cursor');
  await page.locator('#MENU_TOGGLE').focus();
  await page.keyboard.press('Tab');
  await assertVisibleFocus(page, 'CANVAS');
  await assertRenderedFocusRing(page, '#CANVAS');
  console.log('Chromium: pointer swaps are preserved');

  // Solve a jumbled puzzle by keyboard; completion is announced, not alerted.
  const completeMessage = page.locator('#PUZZLE_COMPLETE');
  assert.equal(await completeMessage.isHidden(), true);
  assert.equal(await completeMessage.getAttribute('aria-live'), null, 'the visible message is not a second live region');
  assert.equal(await completeMessage.getAttribute('role'), null);
  await recordAnnouncements(page);
  await page.locator('#JUMBLE').click();
  assert.deepEqual(dialogs, ['confirm']);
  assert.match(await page.locator('#PUZZLE_STATUS').textContent(), /^Tiles jumbled\. \d+% complete\.$/);
  await assertLandmarks(page, 'a jumbled puzzle in play');
  await page.locator('#CANVAS').focus();
  let announcements = 0;
  for(let target = 0; target < 16; target++)
  {
    const source = await page.evaluate(index => {
      const { fragments, original } = window.jumbler;
      return fragments.findIndex(tile => tile.frag === original[index].frag);
    }, target);
    if(source === target) continue;
    await moveCursorTo(page, source);
    await page.keyboard.press('Enter');
    await moveCursorTo(page, target);
    await page.keyboard.press('Enter');
    assert.match(await page.locator('#PUZZLE_STATUS').textContent(), /^Swapped row \d+, column \d+ with row \d+, column \d+\./);
    announcements++;
  }
  assert.ok(announcements > 0);
  assert.equal(await page.locator('#PUZZLE_STATUS').textContent().then(text => text.endsWith('Puzzle complete. Well done!')), true);
  assert.equal(await page.locator('#COMPLETED').textContent(), '100%');
  assert.deepEqual(dialogs, ['confirm'], 'completion does not open an alert');
  assert.equal(await completeMessage.isVisible(), true);
  assert.equal(await completeMessage.textContent(), 'Puzzle complete');
  assert.equal(await completionAnnouncements(page), 1, 'completion is announced once');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'CANVAS', 'completion keeps focus on the puzzle');
  console.log('Chromium: a jumbled puzzle can be solved by keyboard and completion is shown and announced politely once');
  await assertLandmarks(page, 'the puzzle completed');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'CANVAS', 'the scan leaves focus on the puzzle');

  // A same-tile pointer drop on a solved puzzle neither hides nor repeats completion.
  const announcedBefore = await page.evaluate(() => window.__announcements.length);
  await pointerSwap(page, 0, 0);
  assert.equal(await completeMessage.isVisible(), true);
  assert.equal(await page.evaluate(() => window.__announcements.length), announcedBefore);

  // Unsolving clears the message; re-solving by pointer shows and announces it again.
  await pointerSwap(page, 0, 1);
  assert.equal(await completeMessage.isHidden(), true);
  assert.notEqual(await page.locator('#COMPLETED').textContent(), '100%');
  await pointerSwap(page, 0, 1);
  assert.equal(await completeMessage.isVisible(), true);
  assert.equal(await page.locator('#COMPLETED').textContent(), '100%');
  assert.equal(await page.locator('#PUZZLE_STATUS').textContent(), 'Puzzle complete. Well done!');
  assert.equal(await completionAnnouncements(page), 2);
  console.log('Chromium: unsolving clears completion and re-solving by pointer shows it again');

  // Solve from a fresh jumble by pointer, then check reshuffle, new puzzle and rescale clear it.
  await page.locator('#JUMBLE').click();
  assert.equal(await completeMessage.isHidden(), true, 'reshuffling clears completion');
  await solveByPointer(page);
  assert.equal(await completeMessage.isVisible(), true);
  assert.equal(await page.locator('#PUZZLE_STATUS').textContent(), 'Puzzle complete. Well done!');
  assert.equal(await completionAnnouncements(page), 3);
  assert.deepEqual(dialogs, ['confirm', 'confirm'], 'pointer completion does not open an alert');
  console.log('Chromium: a jumbled puzzle can be solved by pointer and completion is shown and announced once');

  await page.locator('#MENU_TOGGLE').click();
  await page.locator('#PLAY').click();
  assert.equal(await completeMessage.isHidden(), true, 'a new puzzle clears completion');
  await page.locator('#MENU_TOGGLE').click();
  await page.locator('#ORIGINAL').click();
  await page.locator('#JUMBLE').click();
  await solveByPointer(page);
  assert.equal(await completeMessage.isVisible(), true);
  const scale = await page.locator('#SCALE_DOWN').isEnabled() ? '#SCALE_DOWN' : '#SCALE_UP';
  await page.locator(scale).click();
  assert.equal(await completeMessage.isHidden(), true, 'rescaling clears completion');
  assert.equal(await completionAnnouncements(page), 4);
  console.log('Chromium: reshuffling, a new puzzle and rescaling clear stale completion');

  await page.close();
}

// The labelled image selector picks which imported image Play loads, by keyboard.
async function verifyImageSelector(browser)
{
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.jumbler));

  const selector = page.getByRole('combobox', { name: 'Current image' });
  assert.equal(await selector.count(), 1);
  assert.equal(await selector.getAttribute('id'), 'UPLOADED');
  assert.equal(await page.getByLabel('Current image', { exact: true }).getAttribute('id'), 'UPLOADED');

  const status = await importFiles(page, [
    { name: 'blue.png', mimeType: 'image/png', buffer: await fixture(page, 64, 64, '#3166b1') },
    { name: 'red.png', mimeType: 'image/png', buffer: await fixture(page, 64, 64, '#b13131') },
  ]);
  assert.match(status, /2 images ready/);
  assert.deepEqual(await page.locator('#UPLOADED option').allTextContents(), ['blue.png', 'red.png']);

  await page.locator('#THEME').focus();
  await page.keyboard.press('Tab');
  await assertVisibleFocus(page, 'UPLOADED');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'UPLOADED');
  assert.equal(await page.locator('#UPLOADED').inputValue(), '1');
  assert.equal(await page.locator('#UPLOADED option:checked').textContent(), 'red.png');
  await tabTo(page, 'PLAY');
  await page.keyboard.press('Enter');
  assert.match(await page.locator('#PUZZLE_STATUS').textContent(), /Puzzle ready/);
  assert.deepEqual(await canvasPixel(page, 1, 1), [177, 49, 49], 'Play loads the selected red image');

  await page.locator('#UPLOADED').focus();
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.locator('#UPLOADED option:checked').textContent(), 'blue.png');
  await tabTo(page, 'PLAY');
  await page.keyboard.press('Space');
  assert.deepEqual(await canvasPixel(page, 1, 1), [49, 102, 177], 'Play switches back to the selected blue image');
  console.log('Chromium: the "Current image" selector is labelled and switches images by keyboard');

  await page.close();
}

try
{
  await waitForServer();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.jumbler));
  assert.equal(await page.locator('#PLAY').isDisabled(), true);
  assert.equal(await page.locator('#IMPORT').getAttribute('accept'), 'image/png,image/jpeg,image/webp,image/gif');

  let status = await importFiles(page, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
  assert.match(status, /Choose PNG/);
  assert.equal(await page.locator('#UPLOADED option').count(), 0);
  assert.equal(await page.locator('#PLAY').isDisabled(), true);
  console.log('Chromium: unsupported file rejected before selector or play changes');

  await page.evaluate(() => {
    window.__decodeCalls = 0;
    const decode = Image.prototype.decode;
    Image.prototype.decode = function(...args) {
      window.__decodeCalls++;
      return decode.apply(this, args);
    };
  });
  status = await importFiles(page, [{ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a png') }]);
  assert.match(status, /could not be decoded/);
  assert.equal(await page.evaluate(() => window.__decodeCalls), 0);
  status = await importFiles(page, [{ name: 'corrupt-idat.png', mimeType: 'image/png', buffer: corruptDecodedPng() }]);
  assert.match(status, /could not be decoded/);
  assert.equal(await page.evaluate(() => window.__decodeCalls), 1);
  assert.equal(await page.locator('#UPLOADED option').count(), 0);
  assert.equal(await page.locator('#PLAY').isDisabled(), true);
  console.log('Chromium: header rejection skips decode; corrupt image data fails in Chromium decode and leaves play disabled');

  const valid = await fixture(page);
  await page.evaluate(() => { window.__decodeCalls = 0; });
  status = await importFiles(page, [
    { name: 'good.png', mimeType: 'image/png', buffer: valid },
    { name: 'bad.png', mimeType: 'image/png', buffer: corruptDecodedPng() },
  ]);
  assert.match(status, /could not be decoded/);
  assert.equal(await page.evaluate(() => window.__decodeCalls), 2);
  assert.equal(await page.locator('#UPLOADED option').count(), 0);
  assert.equal(await page.locator('#PLAY').isDisabled(), true);
  console.log('Chromium: a decode failure after a valid image leaves a multi-file batch uncommitted');

  status = await importFiles(page, [{ name: 'valid.png', mimeType: 'image/png', buffer: valid }]);
  assert.match(status, /ready to play/);
  assert.equal(await page.locator('#PLAY').isEnabled(), true);
  assert.deepEqual(await page.locator('#UPLOADED option').allTextContents(), ['valid.png']);
  await page.locator('#PLAY').click();
  assert.equal(await page.evaluate(() => window.jumbler.fragments.length), 16);
  await page.evaluate(() => {
    window.__prior = {
      image: window.jumbler.current_img,
      fragments: window.jumbler.fragments,
      width: document.getElementById('CANVAS').width,
      height: document.getElementById('CANVAS').height,
    };
  });
  console.log('Chromium: decoded image appears in selector and plays');

  await page.evaluate(() => { window.__decodeCalls = 0; });
  status = await importFiles(page, [
    { name: 'another-good.png', mimeType: 'image/png', buffer: valid },
    { name: 'another-bad.png', mimeType: 'image/png', buffer: corruptDecodedPng() },
  ]);
  assert.match(status, /could not be decoded/);
  assert.equal(await page.evaluate(() => window.__decodeCalls), 2);
  assert.deepEqual(await page.locator('#UPLOADED option').allTextContents(), ['valid.png']);
  assert.equal(await page.locator('#PLAY').isEnabled(), true);
  await assertPriorPuzzle(page);
  console.log('Chromium: failed decode preserves the selector, play control, and prior playable puzzle');

  await rejectOversizedFiles(page, '10 MiB + 1 byte file', [{ name: 'too-big.png', bytes: 10 * 1024 * 1024 + 1 }],
    /at most 10 MiB/);
  console.log('Chromium: a 10 MiB + 1 byte file attached by path is rejected and preserves the playable puzzle');
  await rejectOversizedFiles(page, 'three 7 MiB files', Array.from({ length: 3 }, (_, index) => ({
    name: `batch-bytes-${index}.png`, bytes: 7 * 1024 * 1024,
  })), /at most 20 MiB/);
  console.log('Chromium: three 7 MiB files attached by path are rejected by the batch limit and preserve the playable puzzle');
  const oversized = await fixture(page, 4097, 1);
  status = await importFiles(page, [{ name: 'wide.png', mimeType: 'image/png', buffer: oversized }]);
  assert.match(status, /dimension or pixel limit/);
  await page.evaluate(() => { window.__decodeCalls = 0; });
  status = await importFiles(page, [{ name: 'compressed-8192.png', mimeType: 'image/png', buffer: oversizedCompressedPng() }]);
  assert.match(status, /dimension or pixel limit/);
  assert.equal(await page.evaluate(() => window.__decodeCalls), 0);
  assert.deepEqual(await page.locator('#UPLOADED option').allTextContents(), ['valid.png']);
  status = await importFiles(page, Array.from({ length: 8 }, (_, index) => ({ name: `batch-${index}.png`, mimeType: 'image/png', buffer: valid })));
  assert.match(status, /at most 8 images/);
  assert.deepEqual(await page.locator('#UPLOADED option').allTextContents(), ['valid.png']);
  assert.equal(await page.evaluate(() => {
    const puzzle = window.jumbler;
    return puzzle.current_img === window.__prior.image && puzzle.fragments === window.__prior.fragments;
  }), true);
  console.log('Chromium: file, compressed image dimensions, batch-size, and image-count limits preserve the puzzle before decode');

  for(const [rows, columns] of [['0', '4'], ['33', '4'], ['17', '16'], ['1.5', '4'], ['1e2', '4']])
  {
    await page.evaluate(([r, c]) => {
      document.getElementById('ROWS').value = r;
      document.getElementById('COLUMNS').value = c;
    }, [rows, columns]);
    await page.locator('#PLAY').click();
    assert.match(await page.locator('#STATUS').textContent(), /Enter whole rows and columns/);
    await assertPriorPuzzle(page);
  }
  assert.equal(await page.locator('#PLAY').isEnabled(), true);
  console.log('Chromium: invalid grids preserve the previous playable puzzle');

  await page.locator('#ROWS').fill('4');
  await page.locator('#COLUMNS').fill('4');
  await page.locator('#PLAY').click();
  assert.equal(await page.evaluate(() => window.jumbler.fragments.length), 16);
  console.log('Chromium: valid play continues after rejected inputs');

  await page.reload();
  await page.waitForFunction(() => Boolean(window.jumbler));
  const large = await fixture(page, 4096, 2048);
  status = await importFiles(page, [
    { name: 'large-a.png', mimeType: 'image/png', buffer: large },
    { name: 'large-b.png', mimeType: 'image/png', buffer: large },
  ]);
  assert.match(status, /2 images ready/);
  status = await importFiles(page, [{ name: 'large-c.png', mimeType: 'image/png', buffer: large }]);
  assert.match(status, /decoded pixel limit/);
  assert.equal(await page.locator('#UPLOADED option').count(), 2);
  console.log('Chromium: decoded-image library pixel budget is enforced');

  await verifyAccessibility(browser);
  await verifyImageSelector(browser);
}
catch(error)
{
  console.error('Browser verification failed:', error);
  console.error('Vite output:', serverLog);
  process.exitCode = 1;
}
finally
{
  await browser?.close();
  server.kill('SIGTERM');
  await Promise.race([new Promise(resolve => server.once('exit', resolve)), delay(2000)]);
  if(server.exitCode === null) server.kill('SIGKILL');
}
