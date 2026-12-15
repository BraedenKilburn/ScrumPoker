import type { ServerWebSocket } from "bun";
import { describe, expect, test } from "bun:test";
import type { ClientMessage, WebSocketData } from "@shared/types";
import { createClientMessageHandler } from "../clientMessageHandler";
import { ConnectionManager } from "../connectionManager";
import { DisconnectManager } from "../disconnectManager";
import { REACTION_REFILL_INTERVAL_MS, ReactionRateLimiter } from "../reactionRateLimiter";
import { InMemoryRoomManager } from "../roomManager";
import { createRoomMembership } from "../roomMembership";
import { fakeSocket, payloadFor, recordingBroadcaster } from "./testDoubles";

type Socket = ServerWebSocket<WebSocketData>;

function setup() {
  const roomManager = new InMemoryRoomManager();
  const connectionManager = new ConnectionManager();
  const disconnectManager = new DisconnectManager();
  let now = 0;
  const rateLimiter = new ReactionRateLimiter(() => now);
  const { broadcaster, calls } = recordingBroadcaster();
  const membership = createRoomMembership({
    roomManager,
    connectionManager,
    disconnectManager,
    broadcaster,
  });
  const handler = createClientMessageHandler({
    roomManager,
    broadcaster,
    rateLimiter,
    membership,
  });

  // Standard room: an admin voter, a second voter, and a spectator.
  const admin = fakeSocket("room1", "admin");
  const voter = fakeSocket("room1", "voter");
  const watcher = fakeSocket("room1", "watcher");
  roomManager.joinRoom("room1", "admin");
  roomManager.joinRoom("room1", "voter");
  roomManager.joinRoom("room1", "watcher", undefined, "spectator");

  const send = (ws: Socket, msg: ClientMessage | string) =>
    handler.handle(ws, typeof msg === "string" ? msg : JSON.stringify(msg));

  return {
    roomManager,
    connectionManager,
    calls,
    send,
    admin,
    voter,
    watcher,
    advance: (ms: number) => (now += ms),
  };
}

describe("clientMessageHandler", () => {
  test("room alerts identify the authenticated actor and share one ordered identity across recipients", () => {
    const { calls, send, admin } = setup();
    send(admin, '{"type":"revealVotes","data":{"actor":"spoofed"}}');
    const first = payloadFor(calls.at(-1), "voter");
    const spectator = payloadFor(calls.at(-1), "watcher");
    expect(first).toHaveProperty("event.actor", "admin");
    expect(first).toHaveProperty("event.stream", expect.any(String));
    expect(first).toHaveProperty("event.sequence", 1);
    expect(spectator).toHaveProperty("event", "event" in first ? first.event : undefined);
    send(admin, { type: "clearVotes" });
    expect(calls.at(-1)).toMatchObject({ msg: { event: { actor: "admin", sequence: 2 } } });
    send(admin, { type: "changeDeck", data: { deck: "tshirt" } });
    expect(calls.at(-1)).toMatchObject({ msg: { event: { actor: "admin", sequence: 3 } } });
  });

  describe("submitVote", () => {
    test("records the vote and broadcasts it masked to the whole room while votes are hidden", () => {
      const { roomManager, calls, send, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "5" } });

      expect(roomManager.voteSnapshot("room1").get("voter")).toBe("?");
      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "userVoted", data: { username: "voter", vote: "?" } },
        },
        {
          to: "reply",
          ws: voter,
          msg: { type: "ownVote", data: { vote: "5", round: 0 } },
        },
      ]);
    });

    test("an accepted withdrawal is confirmed to the voter alone", () => {
      const { calls, send, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "5" } });
      send(voter, { type: "submitVote", data: {} });

      expect(calls.at(-1)).toEqual({
        to: "reply",
        ws: voter,
        msg: { type: "ownVote", data: { vote: null, round: 0 } },
      });
    });

    test("broadcasts the real vote to the whole room once votes are revealed", () => {
      const { calls, send, admin, voter } = setup();

      send(admin, { type: "revealVotes" });
      send(voter, { type: "submitVote", data: { vote: "8" } });

      expect(calls.at(-2)).toEqual({
        to: "room",
        roomId: "room1",
        msg: { type: "userVoted", data: { username: "voter", vote: "8" } },
      });
    });

    test("rejects a vote that is not in the room's deck", () => {
      const { calls, send, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "not-a-card" } });

      expect(calls).toEqual([
        {
          to: "reply",
          ws: voter,
          msg: { type: "error", data: { message: "Invalid vote value" } },
        },
        {
          to: "reply",
          ws: voter,
          msg: { type: "ownVote", data: { vote: null, round: 0 } },
        },
      ]);
    });

    test("rejects votes from spectators", () => {
      const { calls, send, watcher } = setup();

      send(watcher, { type: "submitVote", data: { vote: "5" } });

      expect(calls).toEqual([
        {
          to: "reply",
          ws: watcher,
          msg: { type: "error", data: { message: "Spectators cannot vote" } },
        },
      ]);
    });

    test("a vote cast in an earlier round is dropped and only answered with ownVote", () => {
      const { roomManager, calls, send, admin, voter } = setup();

      send(admin, { type: "clearVotes" });
      const callsBefore = calls.length;
      send(voter, { type: "submitVote", data: { vote: "5", round: 0 } });

      expect(roomManager.voteSnapshot("room1", "voter").get("voter")).toBeNull();
      expect(calls.slice(callsBefore)).toEqual([
        {
          to: "reply",
          ws: voter,
          msg: { type: "ownVote", data: { vote: null, round: 1 } },
        },
      ]);
    });

    test("a vote cast in the current round is recorded and broadcast", () => {
      const { roomManager, calls, send, admin, voter } = setup();

      send(admin, { type: "clearVotes" });
      send(voter, { type: "submitVote", data: { vote: "5", round: 1 } });

      expect(roomManager.voteSnapshot("room1", "voter").get("voter")).toBe("5");
      expect(calls.at(-2)).toEqual({
        to: "room",
        roomId: "room1",
        msg: { type: "userVoted", data: { username: "voter", vote: "?" } },
      });
    });

    test("a vote without a round counts in the current round", () => {
      const { roomManager, calls, send, admin, voter } = setup();

      send(admin, { type: "clearVotes" });
      send(voter, { type: "submitVote", data: { vote: "5" } });

      expect(roomManager.voteSnapshot("room1", "voter").get("voter")).toBe("5");
      expect(calls.at(-2)).toMatchObject({ to: "room", msg: { type: "userVoted" } });
    });

    test("a stale-round retraction does not clear the current round's vote", () => {
      const { roomManager, send, admin, voter } = setup();

      send(admin, { type: "clearVotes" });
      send(voter, { type: "submitVote", data: { vote: "5", round: 1 } });
      send(voter, { type: "submitVote", data: { round: 0 } });

      expect(roomManager.voteSnapshot("room1", "voter").get("voter")).toBe("5");
    });

    test("a vote while locked is refused with an error and answered with the recorded vote", () => {
      const { calls, send, admin, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "3" } });
      send(admin, { type: "lockVotes" });
      const callsBefore = calls.length;
      send(voter, { type: "submitVote", data: { vote: "5" } });

      expect(calls.slice(callsBefore)).toEqual([
        {
          to: "reply",
          ws: voter,
          msg: { type: "error", data: { message: "Votes are locked" } },
        },
        {
          to: "reply",
          ws: voter,
          msg: { type: "ownVote", data: { vote: "3", round: 0 } },
        },
      ]);
    });
  });

  describe("reveal / hide", () => {
    test("admin reveal sends every member an unmasked vote status", () => {
      const { calls, send, admin, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "5" } });
      send(admin, { type: "revealVotes" });

      const call = calls.at(-1);
      expect(call).toMatchObject({ to: "eachMember", roomId: "room1" });
      // Revealed: everyone sees everything, so payloads are identical.
      expect(payloadFor(call, "admin")).toEqual({
        type: "voteStatus",
        event: expect.objectContaining({
          actor: "admin",
          stream: expect.any(String),
          sequence: expect.any(Number),
        }),
        data: { revealed: true, votes: { admin: null, voter: "5" }, round: 0 },
      });
      expect(payloadFor(call, "voter")).toEqual({
        type: "voteStatus",
        event: expect.objectContaining({
          actor: "admin",
          stream: expect.any(String),
          sequence: expect.any(Number),
        }),
        data: { revealed: true, votes: { admin: null, voter: "5" }, round: 0 },
      });
    });

    test("the vote status carries the room's round", () => {
      const { calls, send, admin } = setup();

      send(admin, { type: "clearVotes" });
      send(admin, { type: "revealVotes" });

      expect(payloadFor(calls.at(-1), "voter")).toMatchObject({
        type: "voteStatus",
        data: { round: 1 },
      });
    });

    test("admin hide masks other members' votes but never the recipient's own", () => {
      const { calls, send, admin, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "5" } });
      send(admin, { type: "submitVote", data: { vote: "8" } });
      send(admin, { type: "revealVotes" });
      send(admin, { type: "hideVotes" });

      const call = calls.at(-1);
      expect(call).toMatchObject({ to: "eachMember", roomId: "room1" });

      // Each member sees their own real vote and "?" for everyone else.
      expect(payloadFor(call, "voter")).toEqual({
        type: "voteStatus",
        event: expect.objectContaining({
          actor: "admin",
          stream: expect.any(String),
          sequence: expect.any(Number),
        }),
        data: { revealed: false, votes: { admin: "?", voter: "5" }, round: 0 },
      });
      expect(payloadFor(call, "admin")).toEqual({
        type: "voteStatus",
        event: expect.objectContaining({
          actor: "admin",
          stream: expect.any(String),
          sequence: expect.any(Number),
        }),
        data: { revealed: false, votes: { admin: "8", voter: "?" }, round: 0 },
      });
    });

    test("a hidden payload never carries another member's estimate", () => {
      const { calls, send, admin, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "5" } });
      send(admin, { type: "submitVote", data: { vote: "8" } });
      send(admin, { type: "hideVotes" });

      const call = calls.at(-1);

      // The leak assertion: nobody's payload contains a vote value that
      // isn't their own. A spectator has no vote, so sees only "?".
      const cases: Array<[string, string[]]> = [
        ["voter", ["8"]],
        ["admin", ["5"]],
        ["watcher", ["5", "8"]],
      ];
      for (const [member, forbidden] of cases) {
        const serialized = JSON.stringify(payloadFor(call, member));
        for (const estimate of forbidden) {
          expect(serialized).not.toContain(`"${estimate}"`);
        }
      }
      expect(payloadFor(call, "watcher")).toEqual({
        type: "voteStatus",
        event: expect.objectContaining({
          actor: "admin",
          stream: expect.any(String),
          sequence: expect.any(Number),
        }),
        data: { revealed: false, votes: { admin: "?", voter: "?" }, round: 0 },
      });
    });

    test("non-admin reveal is refused with no broadcast", () => {
      const { roomManager, calls, send, voter } = setup();

      send(voter, { type: "revealVotes" });

      expect(roomManager.getRoomVisibility("room1")).toBe(false);
      expect(calls).toEqual([
        {
          to: "reply",
          ws: voter,
          msg: { type: "error", data: { message: "Only the admin can reveal/hide votes" } },
        },
      ]);
    });
  });

  describe("clearVotes", () => {
    test("clears state and notifies the whole room who acted", () => {
      const { roomManager, calls, send, admin, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "5" } });
      send(admin, { type: "revealVotes" });
      send(admin, { type: "clearVotes" });

      expect(roomManager.voteSnapshot("room1").get("voter")).toBeNull();
      expect(roomManager.getRoomVisibility("room1")).toBe(false);
      expect(calls.at(-1)).toEqual({
        to: "room",
        roomId: "room1",
        msg: {
          type: "votesCleared",
          event: expect.objectContaining({ actor: "admin" }),
          data: { clearedBy: "admin", round: 1 },
        },
      });
    });

    test("non-admin clear is refused", () => {
      const { calls, send, voter } = setup();

      send(voter, { type: "clearVotes" });

      expect(calls).toEqual([
        {
          to: "reply",
          ws: voter,
          msg: { type: "error", data: { message: "Only the admin can clear votes" } },
        },
      ]);
    });
  });

  describe("lock / unlock", () => {
    test("admin lock and unlock broadcast the lock status to the whole room", () => {
      const { calls, send, admin } = setup();

      send(admin, { type: "lockVotes" });
      send(admin, { type: "unlockVotes" });

      expect(calls).toEqual([
        { to: "room", roomId: "room1", msg: { type: "voteLockStatus", data: { locked: true } } },
        { to: "room", roomId: "room1", msg: { type: "voteLockStatus", data: { locked: false } } },
      ]);
    });
  });

  describe("transferAdmin", () => {
    test("admin transfer broadcasts to the whole room", () => {
      const { roomManager, calls, send, admin } = setup();

      send(admin, { type: "transferAdmin", data: { newAdmin: "voter" } });

      expect(roomManager.getAdmin("room1")).toBe("voter");
      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "adminTransferred", data: { newAdmin: "voter" } },
        },
      ]);
    });

    test("transfer to someone outside the room is refused", () => {
      const { roomManager, calls, send, admin } = setup();

      send(admin, { type: "transferAdmin", data: { newAdmin: "stranger" } });

      expect(roomManager.getAdmin("room1")).toBe("admin");
      expect(calls).toEqual([
        {
          to: "reply",
          ws: admin,
          msg: { type: "error", data: { message: "New admin must be in the room" } },
        },
      ]);
    });
  });

  describe("changeDeck", () => {
    test("a real deck change resets votes and broadcasts to the whole room", () => {
      const { roomManager, calls, send, admin, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "5" } });
      send(admin, { type: "changeDeck", data: { deck: "tshirt" } });

      expect(roomManager.getRoomDeck("room1")).toBe("tshirt");
      expect(roomManager.voteSnapshot("room1").get("voter")).toBeNull();
      expect(calls.at(-1)).toEqual({
        to: "room",
        roomId: "room1",
        msg: {
          type: "deckChanged",
          event: expect.objectContaining({ actor: "admin" }),
          data: { deck: "tshirt", round: 1 },
        },
      });
    });

    test("a same-deck confirm is a silent no-op that keeps votes", () => {
      const { roomManager, calls, send, admin, voter } = setup();

      send(voter, { type: "submitVote", data: { vote: "5" } });
      const callsBefore = calls.length;
      send(admin, { type: "changeDeck", data: { deck: "fibonacci" } });

      expect(calls.length).toBe(callsBefore);
      expect(roomManager.voteSnapshot("room1").get("voter")).toBe("?");
    });

    test("an unknown deck id never reaches the room", () => {
      // The rejection itself is clientMessageParser's; what matters here
      // is that a refused message changes nothing and answers the sender.
      const { roomManager, calls, send, admin } = setup();

      send(admin, JSON.stringify({ type: "changeDeck", data: { deck: "tarot" } }));

      expect(roomManager.getRoomDeck("room1")).toBe("fibonacci");
      expect(calls).toEqual([
        {
          to: "reply",
          ws: admin,
          msg: { type: "error", data: { message: "changeDeck requires a known deck" } },
        },
      ]);
    });
  });

  describe("sendReaction", () => {
    test("a valid reaction is broadcast to the whole room with the socket's username", () => {
      const { calls, send, voter } = setup();

      send(voter, { type: "sendReaction", data: { emoji: "🎉" } });

      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "reaction", data: { username: "voter", emoji: "🎉" } },
        },
      ]);
    });

    test("a target in the room is broadcast with the reaction", () => {
      const { calls, send, voter } = setup();

      send(voter, { type: "sendReaction", data: { emoji: "🎉", target: "watcher" } });

      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "reaction", data: { username: "voter", emoji: "🎉", target: "watcher" } },
        },
      ]);
    });

    test("a target who is not a member is dropped; the reaction still goes out", () => {
      const { calls, send, voter } = setup();

      send(voter, { type: "sendReaction", data: { emoji: "🎉", target: "stranger" } });

      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "reaction", data: { username: "voter", emoji: "🎉" } },
        },
      ]);
    });

    test("a burst beyond the bucket gets a rate-limit reply, not a broadcast", () => {
      const { calls, send, voter } = setup();

      for (let i = 0; i < 4; i++) send(voter, { type: "sendReaction", data: { emoji: "👍" } });

      const broadcasts = calls.filter((call) => call.to === "room");
      expect(broadcasts.length).toBe(3);
      expect(calls.at(-1)).toEqual({
        to: "reply",
        ws: voter,
        msg: {
          type: "reactionRateLimited",
          data: { retryAfterMs: REACTION_REFILL_INTERVAL_MS },
        },
      });
    });
  });

  // The eviction sequence itself is a membership transition and is
  // covered in roomMembership.test.ts. What belongs here is the wiring:
  // the message reaches evict(), and a refusal becomes an error reply.
  describe("removeParticipant", () => {
    test("delegates to the membership seam", () => {
      const { roomManager, connectionManager, calls, send, admin, voter } = setup();
      connectionManager.registerConnection("room1", "voter", voter);

      send(admin, { type: "removeParticipant", data: { participant: "voter" } });

      expect(roomManager.isUserInRoom("room1", "voter")).toBe(false);
      expect(calls.filter((call) => "msg" in call).map((call) => call.msg.type)).toEqual([
        "youWereRemoved",
        "participantRemoved",
      ]);
    });

    test("an empty participant is answered, not silently dropped", () => {
      const { calls, send, admin } = setup();

      send(admin, JSON.stringify({ type: "removeParticipant", data: { participant: "" } }));

      expect(calls).toEqual([
        {
          to: "reply",
          ws: admin,
          msg: { type: "error", data: { message: "removeParticipant requires a participant" } },
        },
      ]);
    });

    test("non-admin removal is refused", () => {
      const { roomManager, calls, send, voter } = setup();

      send(voter, { type: "removeParticipant", data: { participant: "admin" } });

      expect(roomManager.isUserInRoom("room1", "admin")).toBe(true);
      expect(calls).toEqual([
        {
          to: "reply",
          ws: voter,
          msg: { type: "error", data: { message: "Only the admin can remove participants" } },
        },
      ]);
    });
  });

  describe("error path", () => {
    test("malformed JSON gets an error reply", () => {
      const { calls, send, voter } = setup();

      send(voter, "not json {");

      expect(calls).toEqual([
        {
          to: "reply",
          ws: voter,
          msg: {
            type: "error",
            data: { message: "Invalid message format. Please send valid JSON." },
          },
        },
      ]);
    });

    test("an unknown message type gets an error reply", () => {
      const { calls, send, voter } = setup();

      send(voter, JSON.stringify({ type: "teleport" }));

      expect(calls).toEqual([
        {
          to: "reply",
          ws: voter,
          msg: { type: "error", data: { message: "Unknown message type" } },
        },
      ]);
    });
  });
});
