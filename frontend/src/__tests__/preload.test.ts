import { expect, it } from "vitest";
import { type Bundle, chunkFiles, LINKED_ROUTES, preloadScript } from "../../preload";

const chunk = (fileName: string, module: string, imports: string[] = [], css: string[] = []) => ({
  type: "chunk" as const,
  fileName,
  facadeModuleId: `/repo${module}`,
  imports,
  viteMetadata: { importedCss: new Set(css) },
});
const bundle: Bundle = {
  "vue.js": chunk("vue.js", "/vue"),
  "shared.js": chunk("shared.js", "/shared", ["vue.js"], ["shared.css"]),
  "room.js": chunk("room.js", "/src/views/RoomView.vue", ["shared.js", "vue.js"], ["room.css"]),
  "toast.js": chunk("toast.js", "/primevue/toast/index.mjs", ["vue.js"]),
  "table.js": chunk("table.js", "/src/views/Table3DView.vue", ["shared.js"]),
  "lobby.js": chunk("lobby.js", "/src/views/Table3DLobby.vue"),
  "room.css": { type: "asset" },
};

it.each([
  ["/", undefined],
  ["/privacy", undefined],
  ["/room/", undefined],
  ["/room/test", "RoomView"],
  ["/room/test/", "RoomView"],
  ["/room/test/deck", undefined],
  ["/3d", "Table3DLobby"],
  ["/3d/", "Table3DLobby"],
  ["/3d/room/test", "Table3DLobby"],
  ["/3d/other", undefined],
])("%s preloads %s", (path, view) => {
  const matches = LINKED_ROUTES.filter((route) => route.path.test(path));
  expect(matches).toHaveLength(view ? 1 : 0);
  if (view) expect(matches[0]!.modules).toContain(`/src/views/${view}.vue`);
});

it("collects a route's chunks, their static imports and CSS once each", () => {
  expect(chunkFiles(bundle, LINKED_ROUTES[0]!.modules).sort()).toEqual(
    ["room.css", "room.js", "shared.css", "shared.js", "toast.js", "vue.js"].sort(),
  );
});

it("fails when a route's chunk is missing", () => {
  expect(() => chunkFiles(bundle, ["/src/views/Gone.vue"])).toThrow("Gone.vue");
});

it("leaves out what the page already loads", () => {
  const script = preloadScript('<link rel="modulepreload" href="/vue.js">', bundle);
  expect(script).toContain('"room.js"');
  expect(script).not.toContain('"vue.js"');
});
