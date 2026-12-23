import { createHash } from "node:crypto";
import type { Plugin } from "vite";

const CHARSET = '<meta charset="UTF-8" />';

/**
 * The policy for a built page. Inline scripts are allowed by hash, so an
 * injected one doesn't run. Styles can't be: PrimeVue writes its theme into
 * <style> elements at runtime. `frame-ancestors` isn't here because browsers
 * ignore it in a <meta>; that one has to be a response header.
 */
export function contentSecurityPolicy(html: string, socketUrl: string): string {
  const hashes = Array.from(
    html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g),
    ([, body]) => `'sha256-${createHash("sha256").update(body!).digest("base64")}'`,
  );
  // The room probe calls the socket's host over HTTP (see modules/api.ts).
  const socket = new URL(socketUrl);
  const probe = `${socket.protocol === "wss:" ? "https:" : "http:"}//${socket.host}`;

  return [
    "default-src 'self'",
    ["script-src 'self'", ...hashes].join(" "),
    "style-src 'self' 'unsafe-inline'",
    // Vite inlines small images and fonts as data: URLs.
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src 'self' ${socket.protocol}//${socket.host} ${probe}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
}

/** Puts the policy in the built index.html. The dev server is left alone: HMR needs inline scripts. */
export function cspPlugin(): Plugin {
  let socketUrl = "";
  return {
    name: "content-security-policy",
    apply: "build",
    configResolved(config) {
      socketUrl = config.env.VITE_SOCKET_URL ?? "";
    },
    transformIndexHtml: {
      order: "post",
      handler(html) {
        if (!socketUrl)
          throw new Error(
            "VITE_SOCKET_URL must be set to build the frontend (see frontend/.env.sample)",
          );
        if (!html.includes(CHARSET))
          throw new Error("index.html has no charset to put the CSP after");
        // Before every script, and after the charset, which must come early.
        const policy = contentSecurityPolicy(html, socketUrl);
        return html.replace(
          CHARSET,
          () => `${CHARSET}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
        );
      },
    },
  };
}
