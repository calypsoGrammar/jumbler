export function hasTile(fragments, index)
{
  return Number.isInteger(index)
    && index >= 0
    && index < fragments.length
    && Boolean(fragments[index]);
}

// Exchanges the images of two tiles, the one change pointer and keyboard play
// make to a puzzle. Returns 'swapped', 'same' when both indexes name one tile,
// or 'invalid' when either index has no tile; only 'swapped' changes anything.
export function swapTiles(fragments, firstIndex, secondIndex)
{
  if(!hasTile(fragments, firstIndex) || !hasTile(fragments, secondIndex)) return 'invalid';

  const first = fragments[firstIndex];
  const second = fragments[secondIndex];
  if(first === second) return 'same';

  const firstImage = first.frag;
  first.frag = second.frag;
  second.frag = firstImage;
  return 'swapped';
}
