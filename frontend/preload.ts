import type { Plugin, Rolldown } from "vite";

const TABLE = ["/src/views/Table3DView.vue", "/src/views/Table3DLobby.vue"];

/**
 * Pages people open straight from a link, and the lazy modules each one starts
 * with (see src/router/routes.ts). A cold /room/:id/deck goes Home and a cold
 * /3d/room/:id goes to the lobby, so neither loads the view it names.
 */
export const LINKED_ROUTES: { path: RegExp; modules: string[] }[] = [
  {
    path: /^\/room\/[^/]+\/?$/,
    modules: ["/src/views/RoomView.vue", "/primevue/toast/index.mjs"],
  },
  { path: /^\/3d(\/room\/[^/]+)?\/?$/, modules: TABLE },
];

type Chunk = Pick<Rolldown.OutputChunk, "type" | "fileName" | "facadeModuleId" | "imports"> & {
  viteMetadata?: { importedCss: Set<string> };
};
export type Bundle = Record<string, Chunk | { type: "asset" }>;

/** Every file the modules' chunks need, static imports and CSS included. */
export function chunkFiles(bundle: Bundle, modules: string[]): string[] {
  const files = new Set<string>();
  const add = (chunk: Chunk) => {
    if (files.has(chunk.fileName)) return;
    files.add(chunk.fileName);
    for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css);
    for (const name of chunk.imports) {
      const imported = bundle[name];
      if (imported?.type === "chunk") add(imported);
    }
  };
  for (const module of modules) {
    const chunk = Object.values(bundle).find(
      (output) => output.type === "chunk" && output.facadeModuleId?.endsWith(module),
    );
    if (chunk?.type !== "chunk") throw new Error(`No chunk to preload for ${module}`);
    add(chunk);
  }
  return [...files];
}

/** An inline script that preloads what the current path needs and `html` doesn't already load. */
export function preloadScript(html: string, bundle: Bundle): string {
  const routes = LINKED_ROUTES.map(({ path, modules }) => {
    const files = chunkFiles(bundle, modules).filter((file) => !html.includes(`"/${file}"`));
    return `[${path}, ${JSON.stringify(files)}]`;
  });
  // A task later, and at low priority: added at once, these take the connections
  // the page's own stylesheet needs, which delays the first paint.
  return `<script>
      setTimeout(() => {
        for (const [path, files] of [${routes.join(", ")}])
          if (path.test(location.pathname))
            for (const file of files) {
              const link = document.createElement("link");
              const css = file.endsWith(".css");
              link.rel = css ? "preload" : "modulepreload";
              if (css) link.as = "style";
              link.crossOrigin = "";
              link.fetchPriority = "low";
              link.href = "/" + file;
              document.head.append(link);
            }
      });
    </script>`;
}

/**
 * Lets a direct link fetch its route's chunks alongside the entry script
 * instead of after it. Must come before cspPlugin(), which hashes the script.
 */
export function preloadPlugin(): Plugin {
  return {
    name: "preload-linked-routes",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        // Before the stylesheet, which would hold an inline script back.
        const entry = html.indexOf('<script type="module"');
        if (!bundle || entry < 0) throw new Error("index.html has no entry script to preload for");
        return `${html.slice(0, entry)}${preloadScript(html, bundle)}\n    ${html.slice(entry)}`;
      },
    },
  };
}
