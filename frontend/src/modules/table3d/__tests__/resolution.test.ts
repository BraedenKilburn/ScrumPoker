import { expect, it } from "vitest";
import { createResolution } from "../resolution";

/** Plays frames whose length depends on how many pixels are drawn. */
function play(full: number, gap: (ratio: number) => number, frames = 300) {
  const resolution = createResolution(full);
  for (let i = 0; i < frames; i++) resolution.sample(gap(resolution.ratio));
  return resolution.ratio;
}

it("stays sharp while frames are quick, whatever one-off hitches there are", () => {
  let i = 0;
  expect(play(2, () => (++i % 20 ? 16.7 : 200))).toBe(2);
});

it("draws fewer pixels until a slow GPU keeps up", () => {
  expect(play(2, (ratio) => 12 * ratio ** 2)).toBe(1.125);
});

it("never goes below one pixel per pixel", () => {
  expect(play(2, (ratio) => 100 * ratio ** 2)).toBe(1);
  expect(play(1, () => 100)).toBe(1);
});

it("gives the pixels back when drawing fewer doesn't help, as with a capped frame rate", () => {
  expect(play(2, () => 33.3)).toBe(2);
});
