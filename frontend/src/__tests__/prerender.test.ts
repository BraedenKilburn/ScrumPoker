import { afterEach, expect, it, vi } from "vitest";
import { renderHome } from "@/prerender";

afterEach(() => vi.unstubAllGlobals());

it("renders a styled, anonymous homepage without reading device preferences", async () => {
  const getItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem });
  const html = await renderHome();
  expect(getItem).not.toHaveBeenCalled();
  expect(html).toContain('id="home-title"');
  expect(html).toContain('id="username"');
  expect(html).toContain('id="roomId"');
  expect(html).toContain("--p-primary-color:");
  expect(html).toContain(".p-inputtext");
  expect(html).not.toContain("<canvas");
});
