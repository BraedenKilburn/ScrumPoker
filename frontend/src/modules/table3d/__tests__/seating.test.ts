import { describe, expect, it } from "vitest";
import { decks } from "@shared/types";
import { seatOrder, seatScale, typeCard, voterAngles } from "../seating";

describe("seatOrder", () => {
  it("keeps everyone in place when someone arrives, whatever their name", () => {
    expect(seatOrder(["bob", "cat"], ["alice", "bob", "cat"])).toEqual(["bob", "cat", "alice"]);
  });

  it("closes the gap when someone leaves", () => {
    expect(seatOrder(["bob", "cat", "alice"], ["alice", "bob"])).toEqual(["bob", "alice"]);
  });
});

describe("seat angles", () => {
  it("never puts anyone in the viewer's place, and spaces voters evenly", () => {
    expect(voterAngles(3)).toEqual([Math.PI / 2, Math.PI, (3 * Math.PI) / 2]);
    expect(voterAngles(0)).toEqual([]);
  });

  it("keeps a crowded table clear of the viewer's hand", () => {
    const angles = voterAngles(15);
    expect(angles).toHaveLength(15);
    expect(angles[0]).toBeCloseTo(0.75);
    expect(angles.at(-1)).toBeCloseTo(2 * Math.PI - 0.75);
  });

  it("shrinks seats only once the table is crowded", () => {
    expect(seatScale(5)).toBe(1);
    expect(seatScale(1)).toBe(1);
    expect(seatScale(31)).toBeLessThan(0.6);
  });
});

describe("typeCard", () => {
  const fibonacci = decks.fibonacci.cards;
  /** Types every key in a row; the last result is what counts. */
  const type = (keys: string, cards = fibonacci) =>
    [...keys].reduce<ReturnType<typeof typeCard>>(
      ({ pending }, key) => typeCard(pending, key, cards),
      { pending: "" },
    );

  it("plays at once when no longer number starts that way", () => {
    expect(type("5")).toEqual({ play: "5", pending: "" });
  });

  it.each(["13", "21", "40"])("plays %s once both digits are in", (card) => {
    expect(type(card[0])).toEqual({ pending: card[0] });
    expect(type(card)).toEqual({ play: card, pending: "" });
  });

  it("plays 10 and 64", () => {
    expect(type("10", decks.linear.cards).play).toBe("10");
    expect(type("64", decks.powers2.cards).play).toBe("64");
  });

  it("starts over when the second digit makes no card", () => {
    expect(type("15")).toEqual({ play: "5", pending: "" });
    expect(type("12")).toEqual({ pending: "2" });
  });

  it("drops a digit no card starts with", () => {
    expect(type("9")).toEqual({ pending: "" });
  });

  it("plays the unsure card for ? with or without shift", () => {
    expect(type("?").play).toBe("?");
    expect(type("/").play).toBe("?");
  });

  it("picks by position on a deck without numbers", () => {
    expect(type("1", decks.tshirt.cards).play).toBe("XS");
    expect(type("5", decks.tshirt.cards).play).toBe("XL");
    expect(type("6", decks.tshirt.cards).play).toBeUndefined();
  });
});
