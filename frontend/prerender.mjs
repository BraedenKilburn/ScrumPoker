import { readFile, writeFile } from "node:fs/promises";
import { renderHome } from "./node_modules/.tmp/ssr/prerender.js";

const file = "dist/index.html";
const shell = await readFile(file, "utf8");
const home = await renderHome();
const marker = "<!--prerender-home-->";
if (!shell.includes(marker)) throw new Error("Missing homepage placeholder");
await writeFile(
  file,
  shell.replace(marker, () => `<div inert>${home}</div>`),
);
