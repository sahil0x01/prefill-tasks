/**
 * Pixel art for the icons: 16x16 bitmaps with 1px strokes, drawn with a few line and box
 * primitives so every stroke is a clean, aligned run of pixels (diagonals step like pixel art).
 * The result is plain rows of text ('#' is a lit pixel), kept apart from React so tests can read it.
 */
export const ICON_SIZE = 16;
const N = ICON_SIZE;

class Canvas {
  private g = Array.from({ length: N }, () => Array<boolean>(N).fill(false));
  set(x: number, y: number, on = true) {
    if (x >= 0 && y >= 0 && x < N && y < N) this.g[y][x] = on;
  }
  /** Horizontal run of `len` pixels from (x, y). */
  h(x: number, y: number, len: number) {
    for (let i = 0; i < len; i++) this.set(x + i, y);
  }
  /** Vertical run of `len` pixels from (x, y). */
  v(x: number, y: number, len: number) {
    for (let i = 0; i < len; i++) this.set(x, y + i);
  }
  /** Straight line between two pixels (Bresenham). */
  line(x0: number, y0: number, x1: number, y1: number) {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.set(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) (err += dy), (x0 += sx);
      if (e2 <= dx) (err += dx), (y0 += sy);
    }
  }
  /** Outline of a w x h box whose top-left pixel is (x, y). */
  rect(x: number, y: number, w: number, h: number) {
    this.h(x, y, w), this.h(x, y + h - 1, w), this.v(x, y, h), this.v(x + w - 1, y, h);
  }
  fill(x: number, y: number, w: number, h: number) {
    for (let j = 0; j < h; j++) this.h(x, y + j, w);
  }
  /** Ring centred at (cx, cy) in pixel coordinates; `keep` can cut it to a part. */
  ring(cx: number, cy: number, r: number, keep: (x: number, y: number) => boolean = () => true) {
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) if (Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r) <= 0.5 && keep(x, y)) this.set(x, y);
  }
  disc(cx: number, cy: number, r: number, keep: (x: number, y: number) => boolean = () => true) {
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r && keep(x, y)) this.set(x, y);
  }
  /** Stamp a small glyph drawn as rows of text. */
  glyph(x: number, y: number, rows: string[]) {
    rows.forEach((row, j) => [...row].forEach((c, i) => c === "#" && this.set(x + i, y + j)));
  }
  rows(): string[] {
    return this.g.map((r) => r.map((on) => (on ? "#" : ".")).join(""));
  }
}

const draw = (f: (c: Canvas) => void): string[] => {
  const c = new Canvas();
  f(c);
  return c.rows();
};

// a sheet with a folded corner, x3..13 y1..14
const sheet = (c: Canvas) => {
  c.h(3, 1, 8), c.v(3, 1, 14), c.h(3, 14, 11), c.v(13, 4, 11);
  c.line(10, 1, 13, 4), c.v(10, 1, 4), c.h(10, 4, 4);
};
// a folder with its tab, x2..14 y3..13
const folder = (c: Canvas) => {
  c.h(2, 3, 4), c.line(5, 3, 7, 5), c.h(7, 5, 8), c.v(2, 3, 11), c.h(2, 13, 13), c.v(14, 5, 9);
};
const plusAt = (c: Canvas, x: number, y: number, arm = 2) => {
  c.h(x - arm, y, arm * 2 + 1), c.v(x, y - arm, arm * 2 + 1);
};
const mirror = (rows: string[]) => rows.map((r) => [...r].reverse().join(""));
const H = (c: Canvas) => (c.v(2, 4, 8), c.v(6, 4, 8), c.h(2, 7, 5));

const ART = {
  file: draw(sheet),
  "file-plus": draw((c) => (sheet(c), plusAt(c, 8, 9))),
  folder: draw(folder),
  "folder-plus": draw((c) => (folder(c), plusAt(c, 8, 9))),
  "chevron-right": draw((c) => (c.line(6, 3, 11, 8), c.line(11, 8, 6, 13))),
  "chevron-left": draw((c) => (c.line(10, 3, 5, 8), c.line(5, 8, 10, 13))),
  "chevron-down": draw((c) => (c.line(3, 6, 8, 11), c.line(8, 11, 13, 6))),
  plus: draw((c) => plusAt(c, 8, 8, 5)),
  x: draw((c) => (c.line(3, 3, 12, 12), c.line(12, 3, 3, 12))),
  trash: draw((c) => {
    c.h(2, 4, 13), c.h(6, 2, 5), c.v(6, 2, 3), c.v(10, 2, 3);
    c.v(4, 5, 9), c.v(12, 5, 9), c.h(4, 13, 9), c.v(6, 7, 5), c.v(10, 7, 5);
  }),
  edit: draw((c) => {
    c.line(4, 10, 10, 4), c.line(6, 12, 12, 6), c.line(10, 4, 12, 6), c.line(4, 10, 3, 13), c.line(3, 13, 6, 12);
  }),
  copy: draw((c) => {
    c.rect(2, 5, 8, 10);
    c.h(5, 2, 9), c.v(13, 2, 10), c.v(5, 2, 3), c.h(10, 11, 4);
  }),
  download: draw((c) => {
    c.v(8, 2, 8), c.line(4, 6, 8, 10), c.line(12, 6, 8, 10);
    c.h(2, 14, 13), c.v(2, 11, 4), c.v(14, 11, 4);
  }),
  archive: draw((c) => {
    c.rect(2, 3, 13, 3), c.v(3, 6, 8), c.v(13, 6, 8), c.h(3, 13, 11), c.h(6, 8, 5);
  }),
  search: draw((c) => (c.ring(7, 7, 4.6), c.line(10, 10, 14, 14))),
  check: draw((c) => (c.line(3, 8, 6, 11), c.line(6, 11, 13, 4))),
  alert: draw((c) => {
    c.line(8, 2, 2, 13), c.line(8, 2, 14, 13), c.h(2, 13, 13), c.v(8, 6, 4), c.set(8, 11);
  }),
  disk: draw((c) => {
    c.h(4, 2, 8), c.h(4, 5, 8), c.h(4, 9, 8), c.h(4, 13, 8), c.v(3, 3, 10), c.v(12, 3, 10);
  }),
  user: draw((c) => {
    c.ring(8, 5.5, 3);
    c.v(3, 12, 3), c.line(3, 12, 5, 10), c.h(5, 10, 7), c.line(11, 10, 13, 12), c.v(13, 12, 3), c.h(3, 14, 11);
  }),
  key: draw((c) => {
    c.ring(5, 8, 3.4), c.h(8, 8, 6), c.v(11, 9, 2), c.v(13, 9, 3);
  }),
  shield: draw((c) => {
    c.h(3, 2, 10), c.v(3, 2, 7), c.v(12, 2, 7), c.line(3, 8, 8, 14), c.line(12, 8, 8, 14);
  }),
  // a cog: a ring with a hub, and a tooth at each of the eight points
  settings: draw((c) => {
    c.ring(8, 8, 4.6), c.ring(8, 8, 1.8);
    c.v(7, 1, 2), c.v(8, 1, 2), c.v(7, 13, 2), c.v(8, 13, 2), c.h(1, 7, 2), c.h(1, 8, 2), c.h(13, 7, 2), c.h(13, 8, 2);
    c.set(3, 3), c.set(12, 3), c.set(3, 12), c.set(12, 12), c.set(2, 2), c.set(13, 2), c.set(2, 13), c.set(13, 13);
  }),
  logout: draw((c) => {
    c.v(2, 2, 12), c.h(2, 2, 6), c.h(2, 13, 6), c.h(6, 8, 8), c.line(10, 5, 13, 8), c.line(10, 11, 13, 8);
  }),
  // half-filled circle: appearance
  palette: draw((c) => (c.ring(8, 8, 5.6), c.disc(8, 8, 5.6, (x) => x >= 8))),
  lines: draw((c) => (c.h(2, 3, 12), c.h(2, 6, 9), c.h(2, 9, 12), c.h(2, 12, 7))),
  "split-right": draw((c) => (c.rect(2, 3, 13, 11), c.v(8, 3, 11))),
  "split-down": draw((c) => (c.rect(2, 3, 13, 11), c.h(2, 8, 13))),
  // a window with a sidebar (with its list marks), and the same with the sidebar hidden
  sidebar: draw((c) => (c.rect(2, 3, 13, 11), c.v(6, 3, 11), c.h(3, 6, 2), c.h(3, 8, 2), c.h(3, 10, 2))),
  "sidebar-off": draw((c) => (c.rect(2, 3, 13, 11), c.v(6, 3, 11))),
  more: draw((c) => (c.fill(2, 7, 2, 2), c.fill(7, 7, 2, 2), c.fill(12, 7, 2, 2))),
  pin: draw((c) => (c.rect(5, 2, 6, 5), c.h(3, 7, 10), c.v(8, 8, 6))),
  undo: draw((c) => {
    c.line(6, 3, 3, 6), c.line(3, 6, 6, 9), c.h(3, 6, 8), c.line(10, 6, 12, 8), c.v(12, 8, 2), c.line(12, 10, 10, 12), c.h(5, 12, 6);
  }),
  bold: draw((c) => {
    c.v(5, 3, 10), c.h(5, 3, 5), c.v(10, 4, 3), c.h(5, 7, 6), c.v(11, 8, 4), c.h(5, 12, 6);
  }),
  italic: draw((c) => (c.h(7, 3, 5), c.h(4, 12, 5), c.line(9, 4, 6, 11))),
  strike: draw((c) => {
    c.h(5, 3, 6), c.v(4, 4, 3), c.h(5, 7, 6), c.v(11, 8, 3), c.h(5, 11, 6), c.h(2, 7, 12);
  }),
  code: draw((c) => (c.line(6, 4, 2, 8), c.line(2, 8, 6, 12), c.line(10, 4, 14, 8), c.line(14, 8, 10, 12))),
  link: draw((c) => (c.rect(1, 5, 8, 6), c.rect(7, 5, 8, 6))),
  "list-ul": draw((c) => {
    for (const y of [3, 7, 11]) c.fill(2, y, 2, 2), c.h(6, y, 8);
  }),
  "list-ol": draw((c) => {
    c.glyph(2, 2, [".#.", "##.", ".#.", ".#.", "###"]);
    c.glyph(2, 9, ["##.", "..#", ".#.", "#..", "###"]);
    c.h(7, 4, 7), c.h(7, 11, 7);
  }),
  tasks: draw((c) => {
    c.rect(2, 2, 5, 5), c.line(3, 4, 4, 5), c.line(4, 5, 5, 3), c.h(9, 4, 5);
    c.rect(2, 9, 5, 5), c.h(9, 11, 5);
  }),
  quote: draw((c) => {
    for (const x of [2, 9]) c.rect(x, 4, 5, 5), c.line(x, 8, x - 1, 11);
  }),
  "code-block": draw((c) => {
    c.h(3, 3, 3), c.v(3, 3, 10), c.h(3, 12, 3), c.h(10, 3, 3), c.v(12, 3, 10), c.h(10, 12, 3);
  }),
  rule: draw((c) => c.h(2, 8, 12)),
  h1: draw((c) => (H(c), c.v(11, 4, 8), c.set(10, 5), c.h(9, 11, 5))),
  h2: draw((c) => (H(c), c.h(9, 4, 5), c.v(13, 5, 2), c.line(13, 7, 9, 10), c.h(9, 11, 5))),
  // drawing page: a frame with a box and an arrow inside
  canvas: draw((c) => (c.rect(2, 2, 13, 13), c.rect(4, 4, 4, 4), c.h(9, 11, 3), c.line(10, 10, 12, 11), c.line(10, 12, 12, 11))),
  cursor: draw((c) => (c.v(4, 2, 11), c.line(4, 2, 12, 10), c.h(8, 10, 5), c.line(4, 12, 7, 10), c.line(8, 11, 10, 14), c.line(9, 11, 11, 14))),
  hand: draw((c) => (c.v(4, 6, 6), c.v(7, 3, 8), c.v(10, 3, 8), c.v(13, 6, 5), c.h(4, 5, 1), c.h(7, 3, 4), c.h(11, 5, 3), c.line(4, 12, 7, 14), c.h(7, 14, 4), c.line(10, 14, 13, 11))),
  box: draw((c) => (c.rect(2, 4, 12, 9), c.h(4, 6, 6), c.h(4, 8, 4))),
  arrow: draw((c) => (c.h(2, 8, 11), c.line(9, 4, 13, 8), c.line(9, 12, 13, 8))),
  pen: draw((c) => (c.line(3, 13, 3, 13), c.line(3, 13, 4, 10), c.line(4, 10, 11, 3), c.line(6, 12, 13, 5), c.line(3, 13, 6, 12), c.line(11, 3, 13, 5))),
  type: draw((c) => (c.h(3, 3, 10), c.v(8, 3, 10), c.h(6, 12, 5))),
  sticky: draw((c) => (c.rect(2, 2, 12, 12), c.h(2, 5, 12), c.h(4, 8, 7), c.h(4, 10, 5))),
  image: draw((c) => (c.rect(2, 3, 13, 10), c.rect(4, 5, 2, 2), c.line(2, 12, 6, 8), c.line(6, 8, 9, 11), c.line(9, 11, 11, 9), c.line(11, 9, 14, 12))),
  minus: draw((c) => c.h(3, 8, 10)),
  fit: draw((c) => (c.h(2, 2, 4), c.v(2, 2, 4), c.h(10, 2, 4), c.v(13, 2, 4), c.h(2, 13, 4), c.v(2, 10, 4), c.h(10, 13, 4), c.v(13, 10, 4))),
  rect: draw((c) => c.rect(2, 3, 12, 10)),
  ellipse: draw((c) => c.glyph(2, 3, ["...######...", "..#......#..", ".#........#.", "#..........#", "#..........#", "#..........#", "#..........#", ".#........#.", "..#......#..", "...######..."])),
  diamond: draw((c) => (c.line(8, 2, 14, 8), c.line(14, 8, 8, 14), c.line(8, 14, 2, 8), c.line(2, 8, 8, 2))),
  line: draw((c) => c.line(3, 13, 13, 3)),
  elbow: draw((c) => (c.h(2, 4, 7), c.v(8, 4, 8), c.h(8, 11, 6))),
  eraser: draw((c) => (c.rect(2, 6, 12, 6), c.v(6, 6, 6), c.fill(2, 6, 4, 6))),
  lock: draw((c) => (c.v(5, 3, 5), c.v(10, 3, 5), c.h(6, 2, 4), c.rect(3, 7, 10, 7), c.fill(7, 10, 2, 2))),
  group: draw((c) => (c.rect(2, 2, 12, 12), c.rect(4, 4, 4, 4), c.rect(8, 8, 4, 4))),
  "align-l": draw((c) => (c.v(2, 2, 12), c.h(4, 4, 9), c.h(4, 10, 5))),
  "align-c": draw((c) => (c.v(8, 2, 12), c.h(3, 4, 11), c.h(5, 10, 7))),
  "align-r": draw((c) => (c.v(13, 2, 12), c.h(3, 4, 9), c.h(7, 10, 5))),
  "align-t": draw((c) => (c.h(2, 2, 12), c.v(4, 4, 9), c.v(10, 4, 5))),
  "align-m": draw((c) => (c.h(2, 8, 12), c.v(4, 3, 11), c.v(10, 5, 7))),
  "align-b": draw((c) => (c.h(2, 13, 12), c.v(4, 4, 9), c.v(10, 7, 6))),
  "dist-h": draw((c) => (c.v(2, 2, 12), c.v(13, 2, 12), c.rect(6, 5, 4, 6))),
  "dist-v": draw((c) => (c.h(2, 2, 12), c.h(2, 13, 12), c.rect(5, 6, 6, 4))),
  front: draw((c) => (c.rect(2, 2, 8, 8), c.fill(6, 6, 8, 8))),
  back: draw((c) => (c.fill(2, 2, 8, 8), c.rect(6, 6, 8, 8))),
  grid: draw((c) => {
    for (const x of [2, 7, 12]) for (const y of [2, 7, 12]) c.fill(x, y, 2, 2);
  }),
  h3: draw((c) => (H(c), c.h(9, 4, 5), c.v(13, 5, 2), c.h(10, 7, 4), c.v(13, 8, 3), c.h(9, 11, 5))),
} satisfies Record<string, string[]>;

export const ICON_ART: Record<string, string[]> = { ...ART, redo: mirror(ART.undo) };
export type IconName = keyof typeof ART | "redo";
