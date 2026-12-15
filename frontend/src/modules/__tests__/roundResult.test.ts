import { describe, expect, it } from "vitest";
import { decks } from "@shared/types";
import { discussionHighlights, roundResult } from "@/modules/roundResult";

const fibonacci = decks.fibonacci.cards;
const votes = (...points: (string | undefined)[]) =>
  points.map((point, i) => ({
    name: `member${i}`,
    point,
    isAdmin: i === 0,
    isCurrentUser: i === 0,
  }));

describe("roundResult", () => {
  it("averages a numeric deck and suggests the nearest card above", () => {
    const result = roundResult(votes("3", "5", "8"), fibonacci);

    expect(result).toMatchObject({ headline: "5.3", headlineLabel: "average", suggested: "8" });
    expect(result.spread).toBe(2);
    expect(result.low?.point).toBe("3");
    expect(result.high?.point).toBe("8");
  });

  it("calls consensus when every vote is the same card", () => {
    expect(roundResult(votes("5", "5"), fibonacci)).toMatchObject({
      consensus: true,
      suggested: "5",
    });
  });

  it("ignores members who have not voted", () => {
    expect(roundResult(votes("5", "5", undefined), fibonacci).consensus).toBe(true);
  });

  it("counts an unsure vote, but leaves it out of the estimate and out of consensus", () => {
    const result = roundResult(votes("?", "5", "5"), fibonacci);

    expect(result.counts).toEqual([
      { value: "?", count: 1 },
      { value: "5", count: 2 },
    ]);
    expect(result).toMatchObject({ headline: "5", estimates: 2, consensus: false });
  });

  it("is not consensus with a single vote", () => {
    expect(roundResult(votes("5"), fibonacci).consensus).toBe(false);
  });

  it("reports the most-picked card on a deck without numbers", () => {
    expect(roundResult(votes("M", "S", "M"), decks.tshirt.cards)).toMatchObject({
      headline: "M",
      headlineLabel: "most picked",
      suggested: "M",
    });
  });

  it("has no suggestion when nobody played a card on the scale", () => {
    expect(roundResult(votes("?", "?"), fibonacci)).toMatchObject({
      headline: "–",
      suggested: null,
      low: null,
      high: null,
    });
  });
});

describe("discussionHighlights", () => {
  const highlight = (
    members: ReturnType<typeof votes>,
    focus: Parameters<typeof discussionHighlights>[2] = null,
  ) => discussionHighlights(roundResult(members, fibonacci), members, focus);

  it("lights everyone at either end of a wide spread, but not an unsure vote", () => {
    expect(highlight(votes("3", "3", "5", "13", "?", undefined))).toEqual([
      "member0",
      "member1",
      "member3",
    ]);
  });

  it("lights nobody when the estimates are close", () => {
    expect(highlight(votes("3", "5"))).toEqual([]);
  });

  it("follows a picked card or person, and lets go once they change their vote", () => {
    const members = votes("3", "5", "5");
    expect(highlight(members, { value: "5" })).toEqual(["member1", "member2"]);
    expect(highlight(members, { value: "5", name: "member2" })).toEqual(["member2"]);
    expect(highlight(members, { value: "3", name: "member2" })).toEqual([]);
  });
});
