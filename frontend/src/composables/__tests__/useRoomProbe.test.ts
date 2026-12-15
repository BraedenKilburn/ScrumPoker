import { afterEach, expect, it, vi } from "vitest";
import { generateRoomId } from "../useRoomProbe";

afterEach(() => vi.unstubAllGlobals());

it("generates eight hex digits even when randomUUID is unavailable", () => {
  vi.stubGlobal("crypto", { getRandomValues: (values: Uint32Array) => values.fill(0xabc) });
  expect(generateRoomId()).toBe("00000abc");
});
