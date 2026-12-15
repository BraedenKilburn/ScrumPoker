import { expect, it } from "vitest";
import { cameraLayout, placeLabels } from "../layout";

it("frames a portrait hand from above and reserves space for wide results", () => {
  const phone = cameraLayout("Auto", 390, 844, true, false);
  const wide = cameraLayout("Auto", 1440, 900, true, false);
  expect(phone.elevation).toBeGreaterThan(wide.elevation);
  expect(phone.offsetY).toBeGreaterThan(0);
  expect(cameraLayout("Auto", 390, 844, true, true).offsetX).toBe(0);
  expect(cameraLayout("Auto", 1440, 900, true, true).offsetX).toBeGreaterThan(wide.offsetX);
  expect(cameraLayout("Presentation", 1440, 900, false, false).orbit).toBe(false);
  expect(cameraLayout("Free orbit", 1440, 900, false, false).orbit).toBe(true);
});

it("staggers overlapping labels between the header and hand and omits offscreen anchors", () => {
  const anchors = [0, 15, 24, 310, 320, 390].map((x, i) => ({
    name: "Voter " + i,
    x,
    y: 225,
    radius: 13,
  }));
  const plates = placeLabels(anchors, 320, 640, 154);
  expect(plates).toHaveLength(5);
  for (const p of plates) {
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(320);
    expect(p.y).toBeGreaterThanOrEqual(68);
    expect(p.y + 28).toBeLessThanOrEqual(640 - 154);
    for (const other of plates) {
      if (p === other) continue;
      expect(
        p.x + p.width <= other.x || other.x + other.width <= p.x || Math.abs(p.y - other.y) >= 28,
      ).toBe(true);
    }
  }
});
