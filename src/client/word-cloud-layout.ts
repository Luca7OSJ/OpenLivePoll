type Size = { width: number; height: number };
type Point = { x: number; y: number };
type Rectangle = Size & Point;

function centeredBox(size: Size, area: Size): Rectangle {
  return { ...size, x: (area.width - size.width) / 2, y: (area.height - size.height) / 2 };
}

export function placeCloudWords(sizes: readonly Size[], area: Size, preferred?: readonly (Point | undefined)[], drift?: readonly Point[]) {
  const gap = Math.min(14, Math.max(6, Math.round(area.width * .012)));
  const placed: Rectangle[] = [];

  for (const [index, size] of sizes.entries()) {
    const center = centeredBox(size, area);
    const position = preferred?.[index];
    const target = position ? { x: position.x - size.width / 2, y: position.y - size.height / 2 } : { x: center.x + (drift?.[index].x ?? 0), y: center.y + (drift?.[index].y ?? 0) };
    let best: Rectangle | undefined;
    let bestScore = Infinity;
    function consider(x: number, y: number) {
      if (x < 0 || y < 0 || x + size.width > area.width || y + size.height > area.height) return;
      const horizontal = (x - target.x) / area.width;
      const vertical = (y - target.y) / area.height;
      const score = horizontal * horizontal + vertical * vertical;
      if (score >= bestScore) return;
      if (placed.some((word) => x < word.x + word.width + gap && x + size.width + gap > word.x
        && y < word.y + word.height + gap && y + size.height + gap > word.y)) return;
      best = { ...size, x, y };
      bestScore = score;
    }

    if (position) {
      consider(Math.max(0, Math.min(target.x, area.width - size.width)), Math.max(0, Math.min(target.y, area.height - size.height)));
    }
    if (placed.length === 0) {
      consider(center.x, center.y);
    } else for (const word of placed) {
      const left = word.x - size.width - gap;
      const right = word.x + word.width + gap;
      const above = word.y - size.height - gap;
      const below = word.y + word.height + gap;
      for (const y of [word.y, word.y + (word.height - size.height) / 2, word.y + word.height - size.height, target.y]) {
        consider(left, y);
        consider(right, y);
      }
      for (const x of [word.x, word.x + (word.width - size.width) / 2, word.x + word.width - size.width, target.x]) {
        consider(x, above);
        consider(x, below);
      }
    }
    if (!best) break;
    placed.push(best);
  }

  if (!placed.length) return undefined;
  const left = Math.min(...placed.map(({ x }) => x));
  const right = Math.max(...placed.map(({ x, width }) => x + width));
  const top = Math.min(...placed.map(({ y }) => y));
  const bottom = Math.max(...placed.map(({ y, height }) => y + height));
  const height = Math.min(area.height, Math.max(bottom - top + gap * 2, area.width * .22));
  const offsetX = (area.width - (right - left)) / 2 - left;
  const offsetY = (height - (bottom - top)) / 2 - top;
  return { height, boxes: placed.map((word) => ({ ...word, x: word.x + offsetX, y: word.y + offsetY })) };
}
