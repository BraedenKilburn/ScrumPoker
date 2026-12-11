import { describe, expect, test } from "vitest";
import { activeSeasonalSets, easterSunday, seasonalAvatarEmojis } from "@shared/seasonalAvatars";
import { avatarEmojis, isAvatarEmoji } from "@shared/types";

/** A local-calendar date, the way the picker reads `new Date()`. */
const on = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12);
const ids = (date: Date) => activeSeasonalSets(date).map((set) => set.id);

describe("activeSeasonalSets", () => {
  test("seventeen days before Christmas offers Christmas and winter, holiday first", () => {
    const sets = activeSeasonalSets(on(2026, 12, 8));
    expect(sets.map((set) => set.id)).toEqual(["christmas", "winter"]);
    expect(sets[0]).toMatchObject({ daysUntil: 17, kind: "holiday" });
    expect(sets[0]?.emojis).toContain("🎄");
  });

  test("New Year rolls in across the year boundary and winter carries on", () => {
    expect(ids(on(2026, 12, 27))).toEqual(["new-year", "winter"]);
    expect(activeSeasonalSets(on(2027, 1, 3)).find((set) => set.id === "new-year")?.daysUntil).toBe(
      -2,
    );
    expect(ids(on(2027, 2, 28))).toContain("winter");
    expect(ids(on(2027, 3, 1))).not.toContain("winter");
  });

  test("floating holidays land on the right weekday", () => {
    // Thanksgiving: fourth Thursday of November.
    expect(
      activeSeasonalSets(on(2026, 11, 26)).find((set) => set.id === "thanksgiving")?.daysUntil,
    ).toBe(0);
    // MLK Day: third Monday of January.
    expect(activeSeasonalSets(on(2027, 1, 18)).find((set) => set.id === "mlk-day")?.daysUntil).toBe(
      0,
    );
    // Memorial Day: last Monday of May.
    expect(
      activeSeasonalSets(on(2027, 5, 31)).find((set) => set.id === "memorial-day")?.daysUntil,
    ).toBe(0);
    // Labor Day: first Monday of September.
    expect(
      activeSeasonalSets(on(2027, 9, 6)).find((set) => set.id === "labor-day")?.daysUntil,
    ).toBe(0);
  });

  test("Easter follows the computus", () => {
    expect(easterSunday(2026)).toEqual({ month: 4, day: 5 });
    expect(easterSunday(2027)).toEqual({ month: 3, day: 28 });
    expect(easterSunday(2038)).toEqual({ month: 4, day: 25 });
  });

  test("a quiet stretch of the year offers nothing seasonal", () => {
    expect(ids(on(2027, 8, 15))).toEqual([]);
  });

  test("Halloween runs all of October and stops after November 1", () => {
    expect(ids(on(2027, 10, 1))).toContain("halloween");
    expect(ids(on(2027, 11, 1))).toContain("halloween");
    expect(ids(on(2027, 11, 2))).not.toContain("halloween");
  });
});

describe("seasonal emoji on the wire", () => {
  test("every suggested emoji, seasonal or year-round, is one the server accepts", () => {
    for (const emoji of [...seasonalAvatarEmojis, ...avatarEmojis])
      expect(isAvatarEmoji(emoji)).toBe(true);
  });

  test("seasonal sets don't repeat a year-round emoji", () => {
    const everyday = new Set<string>(avatarEmojis);
    expect(seasonalAvatarEmojis.filter((emoji) => everyday.has(emoji))).toEqual([]);
  });
});

describe("isAvatarEmoji", () => {
  test.each(["🫎", "👍🏽", "👨‍👩‍👧", "🏳️‍🌈", "🇺🇸", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "👩🏻‍❤️‍💋‍👨🏿"])("accepts any single emoji: %s", (emoji) => {
    expect(isAvatarEmoji(emoji)).toBe(true);
  });

  test.each(["", "a", "1", "🦊🦊", "🦊 ", "<script>", "❄", "😀".repeat(20), 42, null])(
    "refuses anything that isn't exactly one emoji: %s",
    (value) => {
      expect(isAvatarEmoji(value)).toBe(false);
    },
  );
});
