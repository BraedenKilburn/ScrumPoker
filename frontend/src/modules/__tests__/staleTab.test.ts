import { beforeEach, describe, expect, it } from "vitest";
import { claimReload, releaseReload } from "../staleTab";

const chunkError = new TypeError(
  "Failed to fetch dynamically imported module: https://poker.test/assets/RoomView-abc.js",
);

let values: Map<string, string>;
const storage = () => ({
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
  removeItem: (key: string) => void values.delete(key),
});
const blocked = () => {
  throw new Error("The operation is insecure.");
};

beforeEach(() => {
  values = new Map();
});

describe("claimReload", () => {
  it.each([
    chunkError.message,
    "error loading dynamically imported module: https://poker.test/assets/RoomView-abc.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/RoomView-abc.css",
  ])("reloads for: %s", (message) => {
    expect(claimReload(new Error(message), "/room/A", true, storage)).toBe(true);
  });

  it("ignores errors that aren't a missing chunk", () => {
    expect(claimReload(new Error("x is not a function"), "/room/A", true, storage)).toBe(false);
    expect(claimReload(undefined, "/room/A", true, storage)).toBe(false);
  });

  it("reloads once per path while the chunks stay missing", () => {
    expect(claimReload(chunkError, "/room/A", true, storage)).toBe(true);
    expect(claimReload(chunkError, "/room/A", true, storage)).toBe(false);
    expect(claimReload(chunkError, "/room/B", true, storage)).toBe(true);
  });

  it("reloads for the same path again after a navigation worked", () => {
    claimReload(chunkError, "/room/A", true, storage);
    releaseReload(storage);
    expect(claimReload(chunkError, "/room/A", true, storage)).toBe(true);
  });

  it("keeps the page when offline, without using up the one try", () => {
    expect(claimReload(chunkError, "/room/A", false, storage)).toBe(false);
    expect(claimReload(chunkError, "/room/A", true, storage)).toBe(true);
  });

  it("never reloads when storage is blocked", () => {
    expect(claimReload(chunkError, "/room/A", true, blocked)).toBe(false);
    expect(() => releaseReload(blocked)).not.toThrow();
  });
});
