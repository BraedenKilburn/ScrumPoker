import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CloseCode, CloseReason, type ServerMessage } from "@shared/types";

/**
 * The one suite that drives the real entrypoint: Bun's fetch handler, the
 * upgrade, and a live socket. Everything below the transport has its own
 * unit tests — what only shows up here is the wiring, and whether the
 * HTTP probe and the socket agree on what a room is called.
 */

// Must be set before importing index.ts, which passes it to Bun.serve.
process.env.PORT = "0";
// Stands in for the build arg deploy.sh passes, so the version is observable.
process.env.GIT_SHA = "test-sha";

let baseUrl: string;
let stop: () => void;

beforeAll(async () => {
  const { server } = await import("../index");
  baseUrl = `http://${server.hostname}:${server.port}`;
  stop = () => server.stop(true);
});

afterAll(() => stop());

function wsUrl(params: Record<string, string>): string {
  const url = new URL(baseUrl.replace("http:", "ws:"));
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

/** Open a socket and resolve once the join snapshot lands. */
function join(params: Record<string, string>) {
  return new Promise<{ socket: WebSocket; messages: ServerMessage[] }>((resolve, reject) => {
    const socket = new WebSocket(wsUrl(params));
    const messages: ServerMessage[] = [];
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for joinRoomSuccess")),
      2000,
    );

    socket.onmessage = (event) => {
      const msg = JSON.parse(event.data as string) as ServerMessage;
      messages.push(msg);
      if (msg.type === "joinRoomSuccess") {
        clearTimeout(timer);
        resolve({ socket, messages });
      }
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("socket error"));
    };
  });
}

/** Resolve with the first message of `type` that arrives from now on. */
function next(socket: WebSocket, type: ServerMessage["type"]) {
  return new Promise<ServerMessage>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), 2000);
    socket.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data as string) as ServerMessage;
      if (msg.type === type) {
        clearTimeout(timer);
        resolve(msg);
      }
    });
  });
}

/** Resolve with the close frame the socket receives. */
function closeOf(socket: WebSocket) {
  return new Promise<{ code: number; reason: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out waiting for close")), 2000);
    socket.addEventListener("close", (event) => {
      clearTimeout(timer);
      resolve({ code: event.code, reason: event.reason });
    });
  });
}

/** Resolve once the socket has fully closed. */
function closed(socket: WebSocket) {
  return new Promise<void>((resolve) => {
    if (socket.readyState === WebSocket.CLOSED) return resolve();
    socket.addEventListener("close", () => resolve());
  });
}

const probe = (id: string) => fetch(`${baseUrl}/rooms/${id}`);

describe("server", () => {
  describe("health endpoint", () => {
    for (const path of ["/health", "/ws/health"]) {
      test(`GET ${path} answers ok with uptime and the baked-in version only`, async () => {
        const response = await fetch(`${baseUrl}${path}`);

        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        const body = await response.json();
        expect(Object.keys(body).sort()).toEqual(["status", "uptimeSeconds", "version"]);
        expect(body.status).toBe("ok");
        expect(body.version).toBe("test-sha");
        expect(Number.isInteger(body.uptimeSeconds)).toBe(true);
      });
    }

    test("a room named 'health' is still answered by the room probe", async () => {
      const response = await probe("health");

      expect(await response.json()).toEqual({ exists: false, deck: null });
    });
  });

  describe("room existence probe", () => {
    test("reports a room that has never existed", async () => {
      const response = await probe("no-such-room");

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ exists: false, deck: null });
    });

    test("sends CORS headers so the SPA can read the answer cross-origin", async () => {
      const response = await probe("no-such-room");

      expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    });

    test("reports a live room and the deck it was created with", async () => {
      const { socket } = await join({ roomId: "probe-live", username: "admin", deck: "tshirt" });

      const response = await probe("probe-live");
      expect(await response.json()).toEqual({ exists: true, deck: "tshirt" });

      socket.close();
    });

    test("malformed percent-encoding answers the probe instead of failing", async () => {
      const response = await probe("%E0%A4%A");

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ exists: false, deck: null });
    });
  });

  describe("room id normalization", () => {
    test("a room created in one casing is found by the probe in another", async () => {
      const { socket } = await join({ roomId: "Sprint42", username: "admin" });

      // The seed-script scenario: created uppercase, probed lowercase.
      expect(await (await probe("sprint42")).json()).toMatchObject({ exists: true });
      expect(await (await probe("SPRINT42")).json()).toMatchObject({ exists: true });

      socket.close();
    });

    test("two clients spelling the room differently land in the same room", async () => {
      const first = await join({ roomId: "Casing-Test", username: "alice" });
      const second = await join({ roomId: "  casing-test  ", username: "bob" });

      // bob's snapshot lists alice, so they are in one room and not two.
      const snapshot = second.messages.find((msg) => msg.type === "joinRoomSuccess");
      expect(snapshot).toBeDefined();
      if (snapshot?.type === "joinRoomSuccess") {
        expect(Object.keys(snapshot.data.participants).sort()).toEqual(["alice", "bob"]);
        expect(snapshot.data.admin).toBe("alice");
      }

      first.socket.close();
      second.socket.close();
    });
  });

  describe("avatar param", () => {
    test("an allowlisted emoji is worn; anything else falls back to initials", async () => {
      const room = "avatar-param";
      const admin = await join({ roomId: room, username: "admin", avatar: "🦊" });
      const voter = await join({ roomId: room, username: "voter", avatar: "<script>" });

      const snapshot = voter.messages.find((msg) => msg.type === "joinRoomSuccess");
      expect(snapshot).toMatchObject({ data: { avatars: { admin: "🦊" } } });
      if (snapshot?.type === "joinRoomSuccess") expect(snapshot.data.avatars.voter).toBeUndefined();

      admin.socket.close();
      voter.socket.close();
    });

    test("any single emoji is worn, from a seasonal one to a skin-toned or joined sequence", async () => {
      const room = "avatar-any";
      const admin = await join({ roomId: room, username: "admin", avatar: "🎃" });
      const voter = await join({ roomId: room, username: "voter", avatar: "👍🏽" });
      const guest = await join({ roomId: room, username: "guest", avatar: "👨‍👩‍👧" });
      const pair = await join({ roomId: room, username: "pair", avatar: "🦊🦊" });

      const snapshot = pair.messages.find((msg) => msg.type === "joinRoomSuccess");
      expect(snapshot).toMatchObject({
        data: { avatars: { admin: "🎃", voter: "👍🏽", guest: "👨‍👩‍👧" } },
      });
      if (snapshot?.type === "joinRoomSuccess") expect(snapshot.data.avatars.pair).toBeUndefined();

      guest.socket.close();
      pair.socket.close();

      admin.socket.close();
      voter.socket.close();
    });
  });

  describe("stale sockets", () => {
    test("a member's pre-closure socket closing after they rejoined the re-created room leaves them registered", async () => {
      const room = "stale-socket";
      const admin = await join({ roomId: room, username: "admin" });
      const oldVoter = await join({ roomId: room, username: "voter" });

      // The room ends while the voter's old socket is still open.
      const roomClosed = next(oldVoter.socket, "roomClosed");
      admin.socket.close(1000, CloseReason.UserLeft);
      await roomClosed;

      // The room is re-created and the voter rejoins on a new socket.
      const newAdmin = await join({ roomId: room, username: "admin" });
      const newVoter = await join({ roomId: room, username: "voter" });

      // Only now does the old socket's close reach the server.
      oldVoter.socket.close();
      await closed(oldVoter.socket);

      const reveal = next(newVoter.socket, "voteStatus");
      newAdmin.socket.send(JSON.stringify({ type: "revealVotes" }));
      expect(await reveal).toMatchObject({ type: "voteStatus", data: { revealed: true } });

      newAdmin.socket.close();
      newVoter.socket.close();
    });
  });

  describe("same-tab reconnect", () => {
    test("a same-session reconnect while the first socket is open takes over its seat", async () => {
      const room = "takeover";
      const admin = await join({ roomId: room, username: "admin" });
      const first = await join({ roomId: room, username: "voter", session: "tab-1" });
      const firstClose = closeOf(first.socket);

      const second = await join({ roomId: room, username: "voter", session: "tab-1" });

      expect(await firstClose).toEqual({ code: 1000, reason: CloseReason.Superseded });

      // The new socket is the one the room reaches.
      const reveal = next(second.socket, "voteStatus");
      admin.socket.send(JSON.stringify({ type: "revealVotes" }));
      expect(await reveal).toMatchObject({ type: "voteStatus", data: { revealed: true } });

      admin.socket.close();
      second.socket.close();
    });

    test("a different session under a live name is refused with UsernameTaken", async () => {
      const room = "takeover-refused";
      const first = await join({ roomId: room, username: "admin", session: "tab-1" });

      const other = new WebSocket(wsUrl({ roomId: room, username: "admin", session: "tab-2" }));
      const { code } = await closeOf(other);

      expect(code).toBe(CloseCode.UsernameTaken);
      expect(first.socket.readyState).toBe(WebSocket.OPEN);

      first.socket.close();
    });
  });

  describe("admin presence", () => {
    test("the admin's page unloading (1001) keeps the room and tells members the admin lost connection", async () => {
      const room = "admin-reload";
      const admin = await join({ roomId: room, username: "admin" });
      const voter = await join({ roomId: room, username: "voter" });

      const disconnected = next(voter.socket, "userDisconnected");
      admin.socket.close(1001, "");

      expect(await disconnected).toEqual({
        type: "userDisconnected",
        data: { username: "admin" },
      });
      expect(await (await probe(room)).json()).toMatchObject({ exists: true });

      // The admin comes back inside the grace period and still holds the role.
      const returning = await join({ roomId: room, username: "admin" });
      expect(returning.messages.at(-1)).toMatchObject({
        type: "joinRoomSuccess",
        data: { admin: "admin" },
      });

      returning.socket.close(1000, CloseReason.UserLeft);
      await closed(voter.socket);
    });
  });

  describe("upgrade", () => {
    test("rejects a connection with no username", async () => {
      const response = await fetch(`${baseUrl}/?roomId=room1`);

      expect(response.status).toBe(400);
      expect(await response.text()).toBe("Username is required");
    });

    test("rejects a connection with no room id", async () => {
      const response = await fetch(`${baseUrl}/?username=alice`);

      expect(response.status).toBe(400);
      expect(await response.text()).toBe("Room ID is required");
    });

    test("rejects a room id that normalizes to nothing", async () => {
      const response = await fetch(
        `${baseUrl}/?username=alice&roomId=${encodeURIComponent("   ")}`,
      );

      expect(response.status).toBe(400);
      expect(await response.text()).toBe("Room ID is required");
    });
  });
});
