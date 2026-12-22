/** Slower than this (about 40 fps) and motion on the table reads as stutter. */
const SLOW_MS = 25;
/** Frames judged together: the median of these shrugs off a one-off hitch. */
const WINDOW = 30;
const STEP = 0.75;
const LOWEST = 1;

/**
 * Picks how many pixels to draw while the table is moving. Starts at the
 * screen's own ratio and gives some up only when frames arrive slowly and
 * giving them up helps: a browser that caps its frame rate (as phones do to
 * save power), or a slow main thread, gets its sharpness back.
 */
export function createResolution(full: number) {
  let ratio = full;
  let before: { ratio: number; median: number } | null = null;
  let done = full <= LOWEST;
  let gaps: number[] = [];

  return {
    get ratio() {
      return ratio;
    },
    /** @param gap milliseconds since the frame before, both part of one motion */
    sample(gap: number) {
      if (done) return;
      gaps.push(gap);
      if (gaps.length < WINDOW) return;
      const median = gaps.sort((a, b) => a - b)[WINDOW / 2];
      gaps = [];
      if (before && median > before.median * 0.9) {
        ratio = before.ratio;
        done = true;
      } else if (median <= SLOW_MS || ratio === LOWEST) {
        before = null;
      } else {
        before = { ratio, median };
        ratio = Math.max(LOWEST, ratio * STEP);
      }
    },
  };
}
