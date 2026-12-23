import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CloseReason, type ServerMessage } from "@shared/types";
import {
  createRoomConnection,
  type ConnectionStatus,
  type RoomConnection,
} from "../roomConnection";
import { FakeSocket } from "@/testing/fakeSocket";

function setup(url = new URL("ws://localhost:3000/?roomId=r&username=u")) {
  const sockets: FakeSocket[] = [];
  const messages: ServerMessage[] = [];
  const statuses: ConnectionStatus[] = [];
  const network = { offline: false, listeners: new Set<() => void>() };

  const connection: RoomConnection = createRoomConnection({
    url,
    onMessage: (m) => messages.push(m),
    onStatus: (s) => statuses.push(s),
    socketFactory: (u) => {
      const socket = new FakeSocket(u);
      sockets.push(socket);
      return socket;
    },
    network: {
      isOffline: () => network.offline,
      onOnline: (callback) => {
        network.listeners.add(callback);
        return () => network.listeners.delete(callback);
      },
    },
  });

  return {
    connection,
    sockets,
    messages,
    statuses,
    latest: () => sockets[sockets.length - 1]!,
    network,
    comeOnline: () => {
      network.offline = false;
      network.listeners.forEach((listener) => listener());
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  // The top of the jitter range: every wait is the full backoff step.
  vi.spyOn(Math, "random").mockReturnValue(1);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("createRoomConnection", () => {
  it("opens a socket immediately on the given URL", () => {
    const url = new URL("ws://localhost:3000/?roomId=r&username=u");
    const { sockets } = setup(url);

    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toBe(url);
  });

  it("reports connected and delivers parsed server messages", () => {
    const { latest, statuses, messages } = setup();

    latest().emitOpen();
    latest().emitMessage({ type: "votesCleared", data: { clearedBy: "admin" } });

    expect(statuses).toEqual(["connected"]);
    expect(messages).toEqual([{ type: "votesCleared", data: { clearedBy: "admin" } }]);
  });

  describe("senders", () => {
    it("each named sender emits the correct JSON to the socket", () => {
      const { connection, latest } = setup();
      latest().emitOpen();

      connection.submitVote({ vote: "5" });
      connection.revealVotes();
      connection.hideVotes();
      connection.lockVotes();
      connection.unlockVotes();
      connection.clearVotes();
      connection.changeDeck("tshirt");
      connection.sendReaction("🎉");
      connection.transferAdmin("bob");
      connection.removeParticipant("carol");

      expect(latest().sent.map((raw) => JSON.parse(raw))).toEqual([
        { type: "submitVote", data: { vote: "5" } },
        { type: "revealVotes" },
        { type: "hideVotes" },
        { type: "lockVotes" },
        { type: "unlockVotes" },
        { type: "clearVotes" },
        { type: "changeDeck", data: { deck: "tshirt" } },
        { type: "sendReaction", data: { emoji: "🎉" } },
        { type: "transferAdmin", data: { newAdmin: "bob" } },
        { type: "removeParticipant", data: { participant: "carol" } },
      ]);
    });

    it("drops a send while the socket is still connecting, without throwing", () => {
      const { connection, latest } = setup();

      expect(() => connection.submitVote({ vote: "5" })).not.toThrow();
      expect(() => connection.revealVotes()).not.toThrow();

      latest().emitOpen();
      expect(latest().sent).toEqual([]);
    });

    it("drops a send after the socket closed, without throwing", () => {
      const { connection, latest, sockets } = setup();
      latest().emitOpen();
      latest().emitClose(1006);

      expect(() => connection.submitVote({ vote: "5" })).not.toThrow();
      expect(() => connection.clearVotes()).not.toThrow();

      expect(sockets[0]!.sent).toEqual([]);
    });

    it("drops a send while a reconnect socket is still connecting", () => {
      const { connection, latest, sockets } = setup();
      latest().emitOpen();
      latest().emitClose(1006);
      vi.advanceTimersByTime(1000);
      expect(sockets).toHaveLength(2);

      expect(() => connection.lockVotes()).not.toThrow();

      latest().emitOpen();
      expect(sockets.flatMap((s) => s.sent)).toEqual([]);
    });
  });

  describe("reconnection", () => {
    it("reconnects after an unexpected close and reports reconnecting", () => {
      const { sockets, statuses, latest } = setup();
      latest().emitOpen();

      latest().emitClose(1006); // abnormal closure

      expect(statuses).toEqual(["connected", "reconnecting", "reconnecting"]);
      expect(sockets).toHaveLength(1);

      vi.advanceTimersByTime(1000); // first backoff step
      expect(sockets).toHaveLength(2);
    });

    it("backs off exponentially: 1s, 2s, 4s, 8s, 16s, 32s", () => {
      const { sockets, latest } = setup();
      const delays = [1000, 2000, 4000, 8000, 16000, 32000];

      delays.forEach((delay, i) => {
        latest().emitClose(1006);
        // Not yet — the reconnect fires only after the full backoff delay.
        vi.advanceTimersByTime(delay - 1);
        expect(sockets).toHaveLength(i + 1);
        vi.advanceTimersByTime(1);
        expect(sockets).toHaveLength(i + 2);
      });
    });

    it("gives up after the attempt cap with a synthetic roomClosed", () => {
      const { latest, statuses, messages, sockets } = setup();

      // Exhaust all six reconnect attempts.
      for (let attempt = 0; attempt < 6; attempt++) {
        latest().emitClose(1006);
        vi.advanceTimersByTime(1000 * 2 ** attempt);
      }
      expect(sockets).toHaveLength(7);

      // The seventh failure trips the cap.
      latest().emitClose(1006);

      expect(statuses.at(-1)).toBe("failed");
      expect(messages).toContainEqual({
        type: "roomClosed",
        data: { reason: "Unable to reconnect to the room" },
      });
    });

    it("resets the backoff after a successful reconnect", () => {
      const { sockets, latest } = setup();

      latest().emitClose(1006);
      vi.advanceTimersByTime(1000);
      expect(sockets).toHaveLength(2);

      // A clean reopen must reset attempts, so the next drop waits 1s again.
      latest().emitOpen();
      latest().emitClose(1006);
      vi.advanceTimersByTime(999);
      expect(sockets).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(sockets).toHaveLength(3);
    });
  });

  describe("jitter", () => {
    it("shortens a wait by up to half", () => {
      vi.spyOn(Math, "random").mockReturnValue(0);
      const { sockets, latest } = setup();

      latest().emitClose(1006);
      vi.advanceTimersByTime(499);
      expect(sockets).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(sockets).toHaveLength(2);
    });
  });

  describe("coming back online", () => {
    it("never gives up while offline, then retries within the first backoff step", () => {
      const { sockets, latest, statuses, network, comeOnline } = setup();
      latest().emitOpen();
      network.offline = true;

      latest().emitClose(1006);
      for (let attempt = 0; attempt < 10; attempt++) {
        vi.advanceTimersByTime(15_000);
        latest().emitClose(1006);
      }
      expect(statuses.at(-1)).toBe("reconnecting");
      const before = sockets.length;

      comeOnline();
      vi.advanceTimersByTime(1000);
      expect(sockets).toHaveLength(before + 1);
    });

    it("cuts a long backoff short, without a second attempt when it would have ended", () => {
      const { sockets, latest, comeOnline } = setup();
      for (const delay of [1000, 2000, 4000]) {
        latest().emitClose(1006);
        vi.advanceTimersByTime(delay);
      }
      latest().emitClose(1006); // now waiting 8s
      expect(sockets).toHaveLength(4);

      comeOnline();
      vi.advanceTimersByTime(1000);
      expect(sockets).toHaveLength(5);
      latest().emitOpen();
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(5);
    });

    it("leaves a live connection alone", () => {
      const { sockets, latest, comeOnline } = setup();
      latest().emitOpen();

      comeOnline();
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(1);
    });

    it.each([
      ["leaving", (t: ReturnType<typeof setup>) => t.connection.disconnect()],
      [
        "the room closing",
        (t: ReturnType<typeof setup>) => t.latest().emitClose(1000, CloseReason.RoomClosed),
      ],
    ])("stops listening after %s", (_, end) => {
      const t = setup();
      t.latest().emitOpen();
      end(t);

      expect(t.network.listeners.size).toBe(0);
    });
  });

  describe("terminal closes (no reconnect)", () => {
    it("disconnect() closes cleanly and suppresses reconnection", () => {
      const { connection, sockets, statuses } = setup();
      const socket = sockets[0]!;
      socket.emitOpen();

      connection.disconnect();
      expect(socket.closedWith).toEqual({ code: 1000, reason: "User left room" });

      // Even if the close event lands afterward, nothing reconnects.
      socket.emitClose(1000, "User left room");
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(1);
      expect(statuses).toEqual(["connected"]);
    });

    it("username-taken (4001) surfaces roomClosed, reports disconnected and does not reconnect", () => {
      const { latest, messages, statuses, sockets } = setup();

      latest().emitOpen();
      latest().emitClose(4001, "Username is already taken");
      vi.advanceTimersByTime(60_000);

      expect(messages).toEqual([
        { type: "roomClosed", data: { reason: "Username is already taken" } },
      ]);
      expect(statuses).toEqual(["connected", "disconnected"]);
      expect(sockets).toHaveLength(1);
    });

    it("removed-by-admin reports disconnected, adds no message and does not reconnect", () => {
      const { latest, messages, statuses, sockets } = setup();

      latest().emitOpen();
      latest().emitClose(1000, "Removed by admin");
      vi.advanceTimersByTime(60_000);

      expect(messages).toEqual([]);
      expect(statuses).toEqual(["connected", "disconnected"]);
      expect(sockets).toHaveLength(1);
    });
  });

  describe("room closed", () => {
    it("a Room closed close does not reconnect; the roomClosed message already sent the member Home", () => {
      const { latest, messages, statuses, sockets } = setup();

      latest().emitOpen();
      latest().emitClose(1000, CloseReason.RoomClosed);
      vi.advanceTimersByTime(60_000);

      expect(messages).toEqual([]);
      expect(statuses).toEqual(["connected", "disconnected"]);
      expect(sockets).toHaveLength(1);
    });
  });

  describe("same-tab takeover", () => {
    it("the reconnect URL keeps the session id", () => {
      const { latest } = setup(new URL("ws://localhost:3000/?roomId=r&username=u&session=tab-1"));

      latest().emitClose(1006);
      vi.advanceTimersByTime(1000);

      expect(latest().url.searchParams.get("session")).toBe("tab-1");
    });

    it("a Superseded close reports disconnected, surfaces roomClosed and does not reconnect", () => {
      const { latest, messages, statuses, sockets } = setup();

      latest().emitOpen();
      latest().emitClose(1000, CloseReason.Superseded);
      vi.advanceTimersByTime(60_000);

      expect(messages).toEqual([
        { type: "roomClosed", data: { reason: "This room was opened in another tab" } },
      ]);
      expect(statuses).toEqual(["connected", "disconnected"]);
      expect(sockets).toHaveLength(1);
    });
  });

  describe("updateUrl", () => {
    it("replays the updated URL on the next reconnect", () => {
      const { connection, latest } = setup();
      const nextUrl = new URL("ws://localhost:3000/?roomId=r&username=u&deck=tshirt");

      connection.updateUrl(nextUrl);
      latest().emitClose(1006);
      vi.advanceTimersByTime(1000);

      expect(latest().url).toBe(nextUrl);
    });
  });
});
