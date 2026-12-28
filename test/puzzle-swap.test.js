import test from 'node:test';
import assert from 'node:assert/strict';

import { PointerSwapSession } from '../src/javascripts/puzzle-coordinates.js';
import { KeyboardSwapSession } from '../src/javascripts/puzzle-keyboard.js';
import { hasTile, swapTiles } from '../src/javascripts/puzzle-swap.js';

const BOARDS = [
  { across: 5, down: 2, width: 500, height: 160 },
  { across: 2, down: 5, width: 180, height: 600 },
  { across: 1, down: 4, width: 90, height: 400 },
];

function fragments(total)
{
  return Array.from({ length: total }, (_, index) => ({ frag: index }));
}

function images(tiles)
{
  return tiles.map(tile => tile.frag);
}

function centre(index, board)
{
  return {
    x: (index % board.across + 0.5) * board.width / board.across,
    y: (Math.floor(index / board.across) + 0.5) * board.height / board.down,
  };
}

function pointerSwap(board, tiles, firstIndex, secondIndex)
{
  const puzzle = {
    canvasWidth: board.width,
    canvasHeight: board.height,
    tilesAcross: board.across,
    tilesDown: board.down,
    fragments: tiles,
  };
  const session = new PointerSwapSession();
  assert.equal(session.begin(1, centre(firstIndex, board), puzzle), true);
  return session.finish(1, centre(secondIndex, board), puzzle);
}

function moveTo(session, index, board)
{
  for(let step = 0; step < board.down; step++) session.move('ArrowUp', board.across, board.down);
  session.move('Home', board.across, board.down);
  for(let step = 0; step < Math.floor(index / board.across); step++) session.move('ArrowDown', board.across, board.down);
  for(let step = 0; step < index % board.across; step++) session.move('ArrowRight', board.across, board.down);
  assert.equal(session.cursor, index);
}

function keyboardSwap(board, tiles, firstIndex, secondIndex)
{
  const session = new KeyboardSwapSession();
  moveTo(session, firstIndex, board);
  assert.equal(session.activate(tiles).action, 'selected');
  moveTo(session, secondIndex, board);
  return session.activate(tiles);
}

test('swapTiles exchanges only the two named tile images', () => {
  const tiles = fragments(6);
  assert.equal(swapTiles(tiles, 1, 4), 'swapped');
  assert.deepEqual(images(tiles), [0, 4, 2, 3, 1, 5]);
  assert.equal(swapTiles(tiles, 4, 1), 'swapped');
  assert.deepEqual(images(tiles), [0, 1, 2, 3, 4, 5]);
});

test('swapTiles leaves the tiles alone for the same tile', () => {
  const tiles = fragments(4);
  assert.equal(swapTiles(tiles, 2, 2), 'same');
  assert.deepEqual(images(tiles), [0, 1, 2, 3]);
});

test('swapTiles rejects indexes without a tile and changes nothing', () => {
  const tiles = fragments(4);
  const invalid = [-1, 4, 1.5, null, undefined, '1', NaN];
  for(const index of invalid)
  {
    assert.equal(hasTile(tiles, index), false);
    assert.equal(swapTiles(tiles, index, 0), 'invalid');
    assert.equal(swapTiles(tiles, 0, index), 'invalid');
  }
  assert.equal(swapTiles([{ frag: 0 }, null], 0, 1), 'invalid');
  assert.equal(swapTiles([], 0, 0), 'invalid');
  assert.deepEqual(images(tiles), [0, 1, 2, 3]);
});

test('pointer and keyboard play make the same swaps on rectangular boards', () => {
  for(const board of BOARDS)
  {
    const total = board.across * board.down;
    for(let first = 0; first < total; first++)
    {
      for(let second = 0; second < total; second++)
      {
        if(first === second) continue;
        const pointerTiles = fragments(total);
        const keyboardTiles = fragments(total);
        const expected = fragments(total);
        swapTiles(expected, first, second);

        assert.deepEqual(pointerSwap(board, pointerTiles, first, second), { handled: true, valid: true, swapped: true });
        assert.deepEqual(keyboardSwap(board, keyboardTiles, first, second), { action: 'swapped', first, second });
        assert.deepEqual(images(pointerTiles), images(expected));
        assert.deepEqual(images(keyboardTiles), images(expected));
      }
    }
  }
});

test('pointer and keyboard play both leave the board alone for the same tile', () => {
  for(const board of BOARDS)
  {
    const total = board.across * board.down;
    const last = total - 1;
    const pointerTiles = fragments(total);
    const keyboardTiles = fragments(total);

    assert.deepEqual(pointerSwap(board, pointerTiles, last, last), { handled: true, valid: true, swapped: false });
    assert.deepEqual(keyboardSwap(board, keyboardTiles, last, last), { action: 'deselected', first: last, second: last });
    assert.deepEqual(images(pointerTiles), images(fragments(total)));
    assert.deepEqual(images(keyboardTiles), images(fragments(total)));
  }
});

test('pointer and keyboard play both refuse tiles missing from the board', () => {
  const board = BOARDS[0];
  const total = board.across * board.down;

  // The grid still has a tenth cell, but the fragment list ends at nine.
  const pointerTiles = fragments(total - 1);
  assert.deepEqual(
    pointerSwap(board, pointerTiles, 0, total - 1),
    { handled: true, valid: false, swapped: false },
  );
  assert.deepEqual(images(pointerTiles), images(fragments(total - 1)));

  const keyboardTiles = fragments(total);
  const session = new KeyboardSwapSession();
  assert.equal(session.activate(keyboardTiles).action, 'selected');
  keyboardTiles.pop();
  moveTo(session, total - 1, board);
  assert.deepEqual(session.activate(keyboardTiles), { action: 'none', first: null, second: total - 1 });
  assert.equal(session.selected, 0);

  // A selection the board no longer holds is dropped without a swap.
  session.selected = total + 3;
  moveTo(session, 1, board);
  assert.deepEqual(session.activate(keyboardTiles), { action: 'none', first: total + 3, second: 1 });
  assert.equal(session.selected, null);
  assert.deepEqual(images(keyboardTiles), images(fragments(total - 1)));
});

test('cancelling either input path clears the selection without swapping', () => {
  const board = BOARDS[1];
  const total = board.across * board.down;
  const tiles = fragments(total);
  const puzzle = {
    canvasWidth: board.width,
    canvasHeight: board.height,
    tilesAcross: board.across,
    tilesDown: board.down,
    fragments: tiles,
  };

  const pointer = new PointerSwapSession();
  assert.equal(pointer.begin(3, centre(0, board), puzzle), true);
  assert.equal(pointer.cancel(3), true);
  assert.deepEqual(pointer.finish(3, centre(total - 1, board), puzzle), { handled: false, valid: false, swapped: false });

  const keyboard = new KeyboardSwapSession();
  keyboard.activate(tiles);
  assert.equal(keyboard.cancel(), true);
  moveTo(keyboard, total - 1, board);
  assert.equal(keyboard.activate(tiles).action, 'selected');

  assert.deepEqual(images(tiles), images(fragments(total)));
});
