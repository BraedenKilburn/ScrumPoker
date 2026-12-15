import { afterEach, expect, it, vi } from "vitest";
import { Group, Scene, Vector3 } from "three";
import { createTableScene, type TableRoom } from "../scene";

// Drive real card transforms without a GPU. Reduced motion completes each
// tween in one frame, so a roster change before that frame interrupts it.
let frame: (now: number) => void;
let world: Scene;
vi.mock("three", async (importOriginal) => ({
  ...(await importOriginal<typeof import("three")>()),
  WebGLRenderer: class {
    shadowMap = {};
    capabilities = { getMaxAnisotropy: () => 1 };
    getPixelRatio() {
      return 1;
    }
    setPixelRatio() {}
    setClearColor() {}
    setSize() {}
    setAnimationLoop(callback: typeof frame) {
      frame = callback;
    }
    render(scene: Scene) {
      world = scene;
    }
    clear() {}
    clearDepth() {}
    dispose() {}
  },
}));
vi.mock("three/addons/controls/OrbitControls.js", () => ({
  OrbitControls: class {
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

it("turns a late vote face up even if another voter joins before it lands", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("window", { innerWidth: 800, innerHeight: 600, addEventListener() {} });
  const table = createTableScene({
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
  table.setRoom(room);
  await vi.advanceTimersByTimeAsync(0);
  const voter = { name: "Ben", isAdmin: true, point: "1" };
  table.setRoom({ ...room, voters: [voter] });
  table.setRoom({ ...room, voters: [voter, { name: "Cara", isAdmin: false }] });
  for (let i = 0; i < 3; i++) {
    frame(performance.now());
    await vi.advanceTimersByTimeAsync(16);
  }
  // The two meshes of the played card are its front and back.
  const card = world.children.find(
    (child) => child instanceof Group && child.children.length === 2,
  );
  expect(card!.getWorldDirection(new Vector3()).y).toBeGreaterThan(0);
  table.dispose();
});
