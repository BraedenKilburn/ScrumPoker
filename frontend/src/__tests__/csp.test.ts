import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { contentSecurityPolicy } from "../../csp";

const sha = (body: string) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`;

it("allows each inline script by hash, and no other inline script", () => {
  const html = `<script>one()</script><script type="module" src="/a.js"></script><script>
    two()
  </script>`;
  const scripts = contentSecurityPolicy(html, "wss://example.com/ws")
    .split("; ")
    .find((part) => part.startsWith("script-src"));

  expect(scripts).toBe(`script-src 'self' ${sha("one()")} ${sha("\n    two()\n  ")}`);
});

it.each([
  ["wss://example.com/ws", "wss://example.com https://example.com"],
  ["ws://localhost:3000", "ws://localhost:3000 http://localhost:3000"],
])("lets %s be reached as a socket and as the room probe", (url, origins) => {
  expect(contentSecurityPolicy("", url)).toContain(`connect-src 'self' ${origins};`);
});
