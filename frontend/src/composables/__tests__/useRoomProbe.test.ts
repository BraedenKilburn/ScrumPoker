import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { checkRoom, type RoomCheck } from "@/modules/api";
import { generateRoomId, useRoomProbe } from "../useRoomProbe";

vi.mock("@/modules/api", () => ({ checkRoom: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

it("generates eight hex digits even when randomUUID is unavailable", () => {
  vi.stubGlobal("crypto", { getRandomValues: (values: Uint32Array) => values.fill(0xabc) });
  expect(generateRoomId()).toBe("00000abc");
});

describe("recentCheck", () => {
  const open: RoomCheck = { exists: true, deck: "tshirt" };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(checkRoom).mockReset().mockResolvedValue(open);
  });
  afterEach(() => vi.useRealTimers());

  async function probed(id: string) {
    const roomId = ref(id);
    const probe = useRoomProbe(roomId);
    await vi.advanceTimersByTimeAsync(400);
    return { roomId, ...probe };
  }

  it("reuses a fresh answer for the same room, however it is spelled", async () => {
    const { recentCheck } = await probed("Sprint42");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(recentCheck(" sprint42 ")).toEqual(open);
  });

  it("reuses a fresh answer that the room doesn't exist", async () => {
    const missing: RoomCheck = { exists: false, deck: null };
    vi.mocked(checkRoom).mockResolvedValue(missing);
    const { recentCheck } = await probed("sprint42");
    expect(recentCheck("sprint42")).toEqual(missing);
  });

  it("drops an answer older than 15 seconds, counted from when it was asked", async () => {
    vi.mocked(checkRoom).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(open), 1_000)),
    );
    const { recentCheck } = await probed("sprint42");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(recentCheck("sprint42")).toEqual(open);
    await vi.advanceTimersByTimeAsync(14_001);
    expect(recentCheck("sprint42")).toBeNull();
  });

  it("never answers for a different room", async () => {
    const { roomId, recentCheck } = await probed("sprint42");
    // Submitted in the same tick as the edit, before the watcher runs.
    roomId.value = "sprint43";
    expect(recentCheck("sprint43")).toBeNull();
    // Still waiting to probe the new ID.
    await nextTick();
    expect(recentCheck("sprint43")).toBeNull();
  });

  it("has no answer while the probe is pending or after it failed", async () => {
    let finish!: (result: RoomCheck | null) => void;
    vi.mocked(checkRoom).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { recentCheck } = await probed("sprint42");
    expect(recentCheck("sprint42")).toBeNull();
    finish(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(recentCheck("sprint42")).toBeNull();
  });
});
