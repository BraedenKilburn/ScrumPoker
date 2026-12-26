import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fetched = new Set<string>();
const views = {
  RoomView: "room",
  DeckChooserView: "deck chooser",
  Table3DView: "3D table",
  Table3DLobby: "3D lobby",
  Table3DRoom: "3D room",
};
vi.mock("@/views/HomeView.vue", () => ({ default: {} }));
vi.mock("primevue/toast", () => ({ default: {} }));

const classic = ["deck chooser", "room"];
const table = ["3D lobby", "3D room", "3D table"];

let page: EventTarget & { location: { pathname: string } };

async function tapOn(pathname: string) {
  page.location.pathname = pathname;
  page.dispatchEvent(new Event("pointerdown"));
  await vi.dynamicImportSettled();
  return [...fetched].sort();
}

beforeEach(async () => {
  vi.resetModules();
  fetched.clear();
  for (const [file, name] of Object.entries(views)) {
    // Registered afresh each time, so a view an earlier test fetched counts again.
    vi.doMock(`@/views/${file}.vue`, () => {
      fetched.add(name);
      return { default: {} };
    });
  }
  page = Object.assign(new EventTarget(), { location: { pathname: "/" } });
  vi.stubGlobal("window", page);
  const { prefetchRoomViews } = await import("../routes");
  prefetchRoomViews();
});
afterEach(() => vi.unstubAllGlobals());

it.each(["/", "/room/abc", "/3dfoo", "/room/3d"])(
  "fetches the classic views on %s",
  async (path) => {
    expect(await tapOn(path)).toEqual(classic);
  },
);

it.each(["/3d", "/3d/", "/3d/room/abc"])("fetches the 3D views on %s", async (path) => {
  expect(await tapOn(path)).toEqual(table);
});

it("still fetches the classic views for someone who leaves 3D", async () => {
  expect(await tapOn("/3d")).toEqual(table);
  expect(await tapOn("/")).toEqual([...classic, ...table].sort());
});
