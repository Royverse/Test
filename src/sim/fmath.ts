// Deterministic maths for the simulation.
//
// The sim may use only + - * / and Math.sqrt: IEEE 754 makes those exact and identical on every JavaScript engine.
// Math.sin, cos, pow and exp are NOT required to be (engines differ in the last bits), so trig comes from a table built
// here with a polynomial that uses only + - * /. Angles are integer "brads": 4096 to a full turn.

export const TURN = 4096;
const QUARTER = TURN / 4;
const PI = 3.141592653589793;

// sin(x) for x in [0, pi/2] by its Taylor series to x^21: error below 1e-16 on that range, + - * / only.
function polySin(x: number): number {
  const x2 = x * x;
  let term = x;
  let sum = x;
  for (let n = 1; n <= 10; n++) {
    term = (-term * x2) / ((2 * n) * (2 * n + 1));
    sum += term;
  }
  return sum;
}

const SIN = new Float64Array(TURN);
for (let i = 0; i <= QUARTER; i++) {
  const v = polySin((i / QUARTER) * (PI / 2));
  SIN[i] = v; // 0..90
  if (i < QUARTER) SIN[2 * QUARTER - i] = v; // 90..180
  SIN[(2 * QUARTER + i) % TURN] = -v; // 180..270
  if (i > 0) SIN[TURN - i] = -v; // 270..360
}
SIN[QUARTER] = 1;
SIN[3 * QUARTER] = -1;

/** sin of an angle in brads (any integer, wraps). */
export function isin(a: number): number {
  return SIN[((a % TURN) + TURN) % TURN];
}
/** cos of an angle in brads. */
export function icos(a: number): number {
  return SIN[(((a + QUARTER) % TURN) + TURN) % TURN];
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
export function sign(v: number): number {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}
export function abs(v: number): number {
  return v < 0 ? -v : v;
}
/** Exact rounding to a grid (keeps floats from drifting apart in long replays, and keeps state hashes readable). */
export function quant(v: number, step = 1 / 65536): number {
  const q = v / step;
  // round half away from zero, built from exact ops
  const r = q < 0 ? -Math.floor(-q + 0.5) : Math.floor(q + 0.5);
  return r * step;
}
/** Squared distance from point p to segment ab, in 2D. */
export function segPointDist2(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = clamp(t, 0, 1);
  const cx = ax + dx * t - px, cy = ay + dy * t - py;
  return cx * cx + cy * cy;
}
/** Squared distance between segments ab and cd in 2D (0 if they cross). */
export function segSegDist2(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): number {
  if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.min(
    segPointDist2(ax, ay, bx, by, cx, cy),
    segPointDist2(ax, ay, bx, by, dx, dy),
    segPointDist2(cx, cy, dx, dy, ax, ay),
    segPointDist2(cx, cy, dx, dy, bx, by),
  );
}
function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}
function segmentsCross(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): boolean {
  const o1 = orient(ax, ay, bx, by, cx, cy), o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay), o4 = orient(cx, cy, dx, dy, bx, by);
  return o1 * o2 < 0 && o3 * o4 < 0;
}
