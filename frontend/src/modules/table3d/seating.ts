/**
 * Where everyone sits at the 3D table. Angles run around the table from
 * the camera's side: 0 is the viewer's own place, nearest the camera.
 */

/** Nobody sits closer than this to the viewer's place: the hand is there. */
const CLEAR_ARC = 0.75;
/** Seats closer together than this start shrinking so they never overlap. */
const FULL_SIZE_STEP = 0.46;

/**
 * The order people sit in: whoever is already seated keeps their place
 * in line, newcomers join the end, so an arrival never reshuffles the table.
 */
export function seatOrder(seated: readonly string[], present: readonly string[]): string[] {
  const here = new Set(present);
  const staying = seated.filter((name) => here.has(name));
  const known = new Set(staying);
  return [...staying, ...present.filter((name) => !known.has(name))];
}

/**
 * Angles for the voters other than the viewer: evenly around the table, then
 * closing up on the far side once that would put someone behind the viewer's
 * hand. The viewer's place is kept even while they spectate.
 */
export function voterAngles(others: number): number[] {
  const even = (2 * Math.PI) / (others + 1);
  if (even >= CLEAR_ARC || others < 2) {
    return Array.from({ length: others }, (_, i) => (i + 1) * even);
  }
  const step = (2 * (Math.PI - CLEAR_ARC)) / (others - 1);
  return Array.from({ length: others }, (_, i) => CLEAR_ARC + i * step);
}

export function seatScale(others: number): number {
  const [first, second] = voterAngles(others);
  return second === undefined ? 1 : Math.min(1, (second - first) / FULL_SIZE_STEP);
}

/**
 * What typing `key` does, given the digits already `pending`: a card to play
 * now, or digits to hold while a longer number is still possible — on a deck
 * with 1 and 13, "1" waits to see whether a 3 follows. The caller plays the
 * pending digits once the typist pauses.
 */
export function typeCard(
  pending: string,
  key: string,
  cards: readonly string[],
): { play?: string; pending: string } {
  // "/" is "?" without shift.
  if (key === "?" || key === "/") return { play: cards.find((card) => card === "?"), pending: "" };
  if (!/^\d$/.test(key)) return { pending: "" };

  const numbers = cards.filter((card) => /^\d+$/.test(card));
  if (!numbers.length) {
    // Number keys pick by position on a deck with no numbers (1 is XS).
    return { play: cards.filter((card) => card !== "?")[Number(key) - 1], pending: "" };
  }
  const typed = pending + key;
  const candidates = numbers.filter((card) => card.startsWith(typed));
  if (candidates.length === 1 && candidates[0] === typed) return { play: typed, pending: "" };
  if (candidates.length) return { pending: typed };
  // Not a number on this deck: the typist started over with this digit.
  return pending ? typeCard("", key, cards) : { pending: "" };
}
