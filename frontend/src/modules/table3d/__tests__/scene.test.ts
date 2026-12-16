import { afterEach, expect, it, vi } from "vitest";
import { Group, type InstancedMesh, Scene, Vector3 } from "three";
import { createTableScene, type TableRoom } from "../scene";

// Drive real card transforms without a GPU. Reduced motion completes each
// tween in one frame, so a roster change before that frame interrupts it.
let frame: (now: number) => void;
let world: Scene;
const draws: boolean[] = [];
vi.mock("three", async (importOriginal) => ({
  ...(await importOriginal<typeof import("three")>()),
  WebGLRenderer: class {
    shadowMap = { needsUpdate: false };
    capabilities = { getMaxAnisotropy: () => 1 };
    getPixelRatio() {
      return 1;
    }
    setPixelRatio() {}
    setClearColor() {}
    setSize() {}

    render(scene: Scene) {
      draws.push(this.shadowMap.needsUpdate);
      world = scene;
    }
    clear() {}
    clearDepth() {}
    dispose() {}
  },
}));
vi.mock("three/addons/controls/OrbitControls.js", () => ({
  OrbitControls: class {
    addEventListener() {}
    target = new Vector3();
    update() {}
    dispose() {}
  },
}));
vi.mock("../textures", () => ({
  readPalette: () => ({ hues: { emerald: "#00ff00" }, hueOf: () => "#00ff00" }),
  createTextures: () => new Proxy({}, { get: () => () => null }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function setup(reduced = true) {
  draws.length = 0;
  vi.useFakeTimers();
  const request = vi.fn((callback: typeof frame) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("document", { hidden: false, addEventListener() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: reduced, addEventListener() {} }));
  vi.stubGlobal("window", { addEventListener() {} });
  const table = createTableScene({
    clientWidth: 800,
    clientHeight: 600,
    addEventListener() {},
    style: {},
  } as unknown as HTMLCanvasElement);
  const room: TableRoom = {
    roomId: "test",
    me: "watcher",
    isVoter: false,
    deck: ["1"],
    voters: [],
    revealed: true,
  };
  return { table, room, request };
}

it("turns a late vote face up even if another voter joins before it lands", async () => {
  const { table, room } = setup();
  table.setRoom(room);
  await vi.advanceTimersByTimeAsync(0);
  const voter = { name: "Ben", isAdmin: true, point: "1" };
  table.setRoom({ ...room, voters: [voter] });
  table.setRoom({ ...room, voters: [voter, { name: "Cara", isAdmin: false }] });
  for (let i = 0; i < 3; i++) {
    frame(performance.now());
    await vi.advanceTimersByTimeAsync(16);
  }
  // A card has two printed faces and a beveled core.
  const card = world.children.find(
    (child) =>
      child instanceof Group &&
      child.children.length === 3 &&
      child.children.every((part) => part.type === "Mesh"),
  );
  expect(card!.getWorldDirection(new Vector3()).y).toBeGreaterThan(0);
  table.dispose();
});

it("reveals a full room together even during a deal and cancels a stale result", async () => {
  const { table, room } = setup(false);
  const revealed = vi.fn();
  table.setHandlers({
    onPlay: vi.fn(),
    onPickMember: vi.fn(),
    onPickStack: vi.fn(),
    onSound: vi.fn(),
    onLabels: vi.fn(),
    onDrag: vi.fn(),
    onRevealed: revealed,
  });
  room.voters = Array.from({ length: 16 }, (_, i) => ({
    name: "Voter " + i,
    isAdmin: false,
    point: "1",
  }));
  table.setRoom({ ...room, revealed: false });
  frame(0);
  table.setRoom(room);
  for (let i = 1; i <= 15; i++) frame(i * 50);
  await vi.advanceTimersByTimeAsync(0);
  expect(revealed).toHaveBeenCalledTimes(1);
  const cards = world.children.filter(
    (child) => child instanceof Group && child.children.every((part) => part.type === "Mesh"),
  );
  expect(cards).toHaveLength(16);
  expect(cards.every((card) => card.getWorldDirection(new Vector3()).y > 0)).toBe(true);
  table.setRoom({ ...room, revealed: false });
  table.setRoom(room);
  table.setRoom({ ...room, revealed: false, voters: [] });
  for (let i = 16; i <= 32; i++) frame(i * 50);
  await vi.advanceTimersByTimeAsync(0);
  expect(revealed).toHaveBeenCalledTimes(1);
  table.dispose();
});

it("sleeps after a still frame and skips unchanged shadows and the spectator hand pass", () => {
  const { table, room, request } = setup();
  table.setRoom({ ...room, revealed: false });
  frame(100);
  expect(request).toHaveBeenCalledTimes(1);
  expect(draws).toEqual([true]);
  table.highlightCard(null);
  frame(200);
  expect(request).toHaveBeenCalledTimes(2);
  expect(draws).toEqual([true, false]);
  table.dispose();
});

it("slides the dealer button to the new admin and hides it when nobody seated runs the room", () => {
  const { table, room } = setup();
  const voters = (admin: string) =>
    ["Ann", "Ben", "Cara"].map((name) => ({ name, isAdmin: name === admin }));
  const dealer = () => world.getObjectByName("Dealer")!;
  table.setRoom({ ...room, revealed: false, voters: voters("Ann") });
  frame(0);
  const before = dealer().position.clone();
  expect(dealer().visible).toBe(true);
  table.setRoom({ ...room, revealed: false, voters: voters("Cara") });
  frame(50);
  expect(dealer().position.distanceTo(before)).toBeGreaterThan(1);
  expect(Math.hypot(dealer().position.x, dealer().position.z)).toBeCloseTo(
    Math.hypot(before.x, before.z),
  );
  table.setRoom({ ...room, revealed: false, voters: voters("") });
  expect(dealer().visible).toBe(false);
  table.dispose();
});

it("stacks a chip per vote for a discussion and clears them afterwards", () => {
  const { table, room } = setup();
  table.setRoom(room);
  table.showDiscussion({
    counts: [
      { value: "3", count: 1 },
      { value: "5", count: 4 },
    ],
    focus: "5",
    names: [],
  });
  frame(0);
  const stacks = world.getObjectByName("Vote stacks")!.children as InstancedMesh[];
  expect(stacks.map(({ name, count }) => [name, count])).toEqual([
    ["3", 1],
    ["5", 4],
  ]);
  expect(stacks[1].position.y).toBeGreaterThan(stacks[0].position.y);
  table.showDiscussion(null);
  expect(world.getObjectByName("Vote stacks")).toBeUndefined();
  table.dispose();
});
