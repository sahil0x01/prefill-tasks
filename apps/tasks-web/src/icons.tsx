/**
 * Pixel icons. Each is a 16x16 bitmap with 1px strokes, so they stay crisp and slim, take the current
 * text colour, and keep stepped pixel diagonals. Default size is 1 (16px). Use `size={3}` for an illustration.
 */
import { ICON_ART, ICON_SIZE, type IconName } from "./icons-art";

export type { IconName };

/** Rows of lit pixels become one path of 1-pixel-tall runs. */
function toPath(rows: string[]): string {
  let d = "";
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/#+/g)) d += `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`;
  });
  return d;
}

const PATHS = new Map(Object.entries(ICON_ART).map(([name, rows]) => [name, toPath(rows)]));

export function Icon({ name, size = 1, className = "" }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${ICON_SIZE} ${ICON_SIZE}`}
      width={ICON_SIZE * size}
      height={ICON_SIZE * size}
      fill="currentColor"
      shapeRendering="crispEdges"
      aria-hidden
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <path d={PATHS.get(name)} />
    </svg>
  );
}
