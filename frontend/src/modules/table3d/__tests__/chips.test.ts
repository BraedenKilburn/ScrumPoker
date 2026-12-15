import { expect, it } from "vitest";
import { chipLayout } from "../chips";

it.each([1, 2, 5, 6, 11, 13])("keeps %i stacks apart and clear of the cards", (size) => {
  const stacks = chipLayout(
    Array.from({ length: size }, (_, i) => ({ value: String(i), count: i ? 1 : 30 })),
  );
  for (const [i, a] of stacks.entries()) {
    // Cards start 2.7 units out from the centre of the felt.
    expect(Math.hypot(a.x, a.z) + a.diameter / 2).toBeLessThan(2.7);
    expect(a.count * a.thickness).toBeLessThanOrEqual(0.96);
    for (const b of stacks.slice(i + 1))
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.diameter);
  }
});

it("puts a handful of stacks in one row, in deck order", () => {
  const stacks = chipLayout(["1", "3", "8"].map((value) => ({ value, count: 2 })));
  expect(new Set(stacks.map(({ z }) => z)).size).toBe(1);
  expect(stacks.map(({ x }) => x)).toEqual(stacks.map(({ x }) => x).sort((a, b) => a - b));
});
