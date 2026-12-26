import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const PACKAGE = "@fontsource-variable/open-sans";
const DROPPED = /open-sans-(?:math|symbols)-/;

/** Each @font-face as its sorted declarations, ignoring formatting. */
function faces(css: string): string[][] {
  return Array.from(css.matchAll(/@font-face\s*\{([^}]*)\}/g), ([, body]) =>
    body!
      .split(";")
      .map((line) => line.replace(/["'\s]/g, ""))
      .filter(Boolean)
      .sort(),
  );
}

it("declares every Open Sans face the package does, except math and symbols", () => {
  const sheet = createRequire(import.meta.url).resolve(`${PACKAGE}/wght.css`);
  const theirs = faces(readFileSync(sheet, "utf8").replaceAll("./files/", `${PACKAGE}/files/`));
  const ours = faces(readFileSync(join(dirname(import.meta.dirname), "fonts.css"), "utf8"));

  expect(ours).toHaveLength(8);
  // Same order too: where ranges overlap, the later face wins.
  expect(ours).toEqual(theirs.filter((face) => !DROPPED.test(face.join())));
});
