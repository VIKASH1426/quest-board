// Stage geometry for the Legion room. One fixed 1120×520 stage (the approved mockup's size), scaled to
// the window with transform: scale(), so every position here is in stage pixels.
export const STAGE = { w: 1120, h: 520 };
export const POOL = { x: 20, y: 20, w: 340, h: 480 };
export const THRONE = { x: 392, y: 20, w: 336, h: 206 };
export const ORDERS = { x: 392, y: 244, w: 336, h: 256 };
export const FIELD = { x: 760, y: 20, w: 340, h: 480 };
export const SOLDIER = { w: 56, h: 72 };
/** Battlegrounds drawn on the stage; more go in the list view (a note says so). */
export const MAX_BATTLEGROUNDS = 3;
export const SPOTS_PER_BATTLEGROUND = 4;

export interface Point { x: number; y: number } // the soldier's centre
export interface Rect { x: number; y: number; w: number; h: number }

const POOL_COLS = 5;
/** Fixed resting spot per agent in the Shadow Pool (5 columns × 3 rows, then a 4th row if ever needed). */
export function poolSpot(index: number): Point {
  const col = index % POOL_COLS;
  const row = Math.floor(index / POOL_COLS);
  return { x: POOL.x + 34 + col * 68, y: POOL.y + 100 + row * 140 };
}

/** Battleground boxes: full size for 1-2, compact for 3. */
export function battlegroundRects(n: number): Rect[] {
  const count = Math.min(n, MAX_BATTLEGROUNDS);
  if (count <= 2) return Array.from({ length: count }, (_, i) => ({ x: FIELD.x, y: FIELD.y + i * 250, w: FIELD.w, h: 230 }));
  const gap = 16;
  const h = (FIELD.h - gap * (count - 1)) / count;
  return Array.from({ length: count }, (_, i) => ({ x: FIELD.x, y: FIELD.y + i * (h + gap), w: FIELD.w, h }));
}

/** Work spot `k` inside a battleground: a row of 4, low enough to leave room for bubbles above. */
export function workSpot(r: Rect, k: number): Point {
  return { x: r.x + 50 + (k % SPOTS_PER_BATTLEGROUND) * 80, y: r.y + Math.max(r.h - 82, 78) }; // room for the two label lines
}

/** A gentle arc between two points (for marching): the midpoint lifted towards the top of the stage. */
export function arc(a: Point, b: Point): { x: number[]; y: number[] } {
  const lift = Math.min(90, Math.abs(a.x - b.x) / 4 + 30);
  return { x: [a.x, (a.x + b.x) / 2, b.x], y: [a.y, Math.min(a.y, b.y) - lift, b.y] };
}
