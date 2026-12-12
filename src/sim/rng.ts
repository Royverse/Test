// Seeded PRNG for the simulation (and for bots, so bot-vs-bot matches replay exactly).
// mulberry32: 32-bit integer ops only (Math.imul and shifts are exact everywhere).

export function nextU32(state: { s: number }): number {
  let t = (state.s = (state.s + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}
/** Uniform in [0, 1). */
export function rand(state: { s: number }): number {
  return nextU32(state) / 4294967296;
}
/** Integer in [0, n). */
export function randInt(state: { s: number }, n: number): number {
  return Math.floor(rand(state) * n);
}
/** Hash a string to a seed (FNV-1a), e.g. a date for the Daily Descent. */
export function seedFrom(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
