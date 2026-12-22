import { afterEach, expect, it, vi } from "vitest";
import { createTextures, readPalette } from "../textures";

afterEach(() => vi.unstubAllGlobals());

it("releases old names and room felt while keeping shared and active textures", () => {
  // Exercise real CanvasTexture disposal without a browser or WebGL context.
  const context = {
    beginPath() {},
    roundRect() {},
    fill() {},
    stroke() {},
    fillText() {},
    fillRect() {},
    measureText: () => ({ width: 80 }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createImageData: () => ({ data: new Uint8ClampedArray(4) }),
    createPattern: () => null,
    putImageData() {},
    setLineDash() {},
    arc() {},
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#112233" }));
  const textures = createTextures(readPalette(), 1);
  const previous = [textures.label("A", false), textures.avatar("B"), textures.felt("old", 0.5)];
  const disposed = previous.map((texture) => vi.spyOn(texture, "dispose"));
  const current = textures.label("Alice", false);
  const shared = textures.avatar("Alice");
  const felt = textures.felt("new", 0.5);
  const active = new Set([current, shared, felt]);
  textures.retainTable(active);
  textures.retainTable(active);
  for (const dispose of disposed) expect(dispose).toHaveBeenCalledTimes(1);
  expect(textures.label("Alice", false)).toBe(current);
  expect(textures.avatar("Alice")).toBe(shared);
  expect(textures.felt("new", 0.5)).toBe(felt);
  expect(textures.label("A", false)).not.toBe(previous[0]);
  textures.dispose();
  for (const dispose of disposed) expect(dispose).toHaveBeenCalledTimes(1);
});
