import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";
import vueDevTools from "vite-plugin-vue-devtools";
import { cspPlugin } from "./csp.ts";
import { preloadPlugin } from "./preload.ts";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [vue(), vueDevTools(), preloadPlugin(), cspPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Keep the engine cacheable across table edits. Three ships its
          // scene primitives separately from the WebGL renderer and controls.
          if (id.includes("/node_modules/three/")) {
            return id.endsWith("/build/three.core.js") ? "three-core" : "three-webgl";
          }
          if (
            id.includes("node_modules/vue") ||
            id.includes("node_modules/@vue") ||
            id.includes("node_modules/pinia")
          ) {
            return "vue";
          }
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@shared": fileURLToPath(new URL("../shared", import.meta.url)),
    },
  },
  server: {
    port: 8080,
    watch: {
      // Only for Docker hosts that don't pass file events into the container
      // (docker-compose.dev.yml sets it); native watching costs nothing at idle.
      usePolling: process.env.VITE_USE_POLLING === "true",
    },
  },
  test: {
    // roomConnection is framework-free (a fake socket is injected), so no
    // DOM environment is needed. Tests co-locate under src/**/__tests__/.
    environment: "node",
    include: ["src/**/__tests__/**/*.test.ts"],
  },
});
