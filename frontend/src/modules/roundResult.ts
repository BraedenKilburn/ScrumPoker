import { deckScale } from "@/modules/deckTone";
import type { RoomMember } from "@/modules/roomState";

export type Estimate = { name: string; point: string; isCurrentUser: boolean };

export type RoundResult = {
  /** Every card played, in deck order, with how many played it. */
  counts: { value: string; count: number }[];
  headline: string;
  headlineLabel: string;
  /** The card to settle on; null when nobody played one on the scale. */
  suggested: string | null;
  /** Steps on the scale between the lowest and highest estimate. */
  spread: number;
  consensus: boolean;
  low: Estimate | null;
  high: Estimate | null;
  /** How many estimates are on the scale (not "?"). */
  estimates: number;
};

/**
 * What a revealed round says: the average (or most-picked card, on a
 * non-numeric deck), the card nearest above it, and who to hear from.
 * Off-scale cards count as votes but never as estimates.
 */
export function roundResult(members: readonly RoomMember[], cards: readonly string[]): RoundResult {
  const scale = deckScale(cards);
  const votes = members.flatMap(({ name, point, isCurrentUser }) =>
    point == null ? [] : [{ name, point, isCurrentUser }],
  );
  const counts = cards
    .map((value) => ({ value, count: votes.filter((vote) => vote.point === value).length }))
    .filter(({ count }) => count > 0);

  const estimates = votes
    .filter((vote) => scale.includes(vote.point))
    .sort((a, b) => scale.indexOf(a.point) - scale.indexOf(b.point));
  const low = estimates[0] ?? null;
  const high = estimates.at(-1) ?? null;
  const spread = low && high ? scale.indexOf(high.point) - scale.indexOf(low.point) : 0;

  let headline = "–";
  let headlineLabel = "No estimates";
  let suggested: string | null = null;
  if (estimates.length && scale.every((card) => Number.isFinite(Number(card)))) {
    const average = estimates.reduce((sum, { point }) => sum + Number(point), 0) / estimates.length;
    headline = String(Math.round(average * 10) / 10);
    headlineLabel = "average";
    suggested = scale.find((card) => Number(card) >= average - 1e-9) ?? scale.at(-1) ?? null;
  } else if (estimates.length) {
    const onScale = counts.filter(({ value }) => scale.includes(value));
    suggested = onScale.reduce((best, next) => (next.count > best.count ? next : best)).value;
    headline = suggested;
    headlineLabel = "most picked";
  }

  return {
    counts,
    headline,
    headlineLabel,
    suggested,
    spread,
    consensus: estimates.length >= 2 && estimates.length === votes.length && spread === 0,
    low,
    high,
    estimates: estimates.length,
  };
}

/** What the team is looking at: everyone on a card, or one person who played it. */
export type DiscussionFocus = { value: string; name?: string };

/**
 * Who to light up: the people in focus or, with nothing picked, everyone at
 * either end of a wide spread. Empty once nobody matches the focus any more.
 */
export function discussionHighlights(
  { spread, low, high }: RoundResult,
  members: readonly RoomMember[],
  focus: DiscussionFocus | null,
): string[] {
  const speaks = ({ name, point }: RoomMember) =>
    focus
      ? point === focus.value && (focus.name === undefined || name === focus.name)
      : spread > 1 && point != null && (point === low?.point || point === high?.point);
  return members.filter(speaks).map(({ name }) => name);
}
