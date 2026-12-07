import { describe, expect, test } from "bun:test";
import { CloseCode, CloseReason, type AvatarEmoji } from "@shared/types";
import { ConnectionManager } from "../connectionManager";
import { DisconnectManager } from "../disconnectManager";
import { InMemoryRoomManager } from "../roomManager";
import { createRoomMembership } from "../roomMembership";
import { fakeScheduler, fakeSocket, recordingBroadcaster } from "./testDoubles";

const GRACE_MS = 30_000;
const ROOM_CLOSED = "The room has closed";

function setup() {
  const roomManager = new InMemoryRoomManager();
  const connectionManager = new ConnectionManager();
  const { scheduler, advance, pendingCount } = fakeScheduler();
  const disconnectManager = new DisconnectManager(scheduler);
  const { broadcaster, calls } = recordingBroadcaster();
  const membership = createRoomMembership({
    roomManager,
    connectionManager,
    disconnectManager,
    broadcaster,
    gracePeriodMs: GRACE_MS,
  });

  /** Open a socket for a member and route its close back through depart. */
  function connect(
    username: string,
    role?: "voter" | "spectator",
    options: { holdClose?: boolean; session?: string; avatar?: AvatarEmoji } = {},
  ) {
    const ws = fakeSocket("room1", username);
    if (role) ws.data.role = role;
    if (options.avatar) ws.data.avatar = options.avatar;
    if (options.session) ws.data.session = options.session;
    ws.holdClose = options.holdClose ?? false;
    ws.onClose = (code, reason) => membership.depart(ws, code, reason);
    membership.arrive(ws);
    return ws;
  }

  return {
    roomManager,
    connectionManager,
    disconnectManager,
    membership,
    calls,
    connect,
    advance,
    pendingCount,
    reset: () => calls.splice(0, calls.length),
  };
}

describe("roomMembership", () => {
  describe("arrive", () => {
    test("a first join creates the room, registers the socket, and snapshots back", () => {
      const { roomManager, connectionManager, calls, connect } = setup();

      const admin = connect("admin");

      expect(roomManager.isUserInRoom("room1", "admin")).toBe(true);
      expect(roomManager.getAdmin("room1")).toBe("admin");
      expect(connectionManager.isConnected("room1", "admin")).toBe(true);
      expect(admin.subscribed).toEqual(["room1"]);
      expect(calls).toEqual([
        {
          to: "roomExcept",
          sender: admin,
          msg: { type: "userJoined", data: { username: "admin", role: "voter" } },
        },
        { to: "reply", ws: admin, msg: expect.objectContaining({ type: "joinRoomSuccess" }) },
      ]);
    });

    test("the announced role comes from room state, not the query param", () => {
      const { calls, connect } = setup();
      connect("admin");

      connect("watcher", "spectator");

      expect(calls.at(-2)).toMatchObject({
        msg: { type: "userJoined", data: { username: "watcher", role: "spectator" } },
      });
    });

    test("a joiner's emoji avatar is announced to the room and carried in snapshots", () => {
      const { calls, connect } = setup();
      connect("admin");

      connect("fox", undefined, { avatar: "🦊" });

      expect(calls.at(-2)).toMatchObject({
        msg: { type: "userJoined", data: { username: "fox", role: "voter", avatar: "🦊" } },
      });
      expect(calls.at(-1)).toMatchObject({
        msg: { type: "joinRoomSuccess", data: { avatars: { fox: "🦊" } } },
      });
    });

    test("a duplicate username is closed with UsernameTaken and never registered", () => {
      const { connectionManager, membership, calls, connect, reset } = setup();
      const original = connect("admin");
      reset();

      const dupe = fakeSocket("room1", "admin");
      membership.arrive(dupe);

      expect(dupe.closed?.code).toBe(CloseCode.UsernameTaken);
      expect(dupe.subscribed).toEqual([]);
      // The original holder keeps the name and the connection.
      expect(connectionManager.getConnection("room1", "admin")).toBe(original);
      expect(calls).toEqual([]);
    });

    test("a reconnect into a destroyed room is treated as a fresh join", () => {
      const { roomManager, disconnectManager, membership, connect, reset } = setup();
      const admin = connect("admin");
      const voter = connect("voter");

      // voter drops into the grace period, then the admin closes the room.
      voter.close(1006, "");
      admin.close(1000, CloseReason.UserLeft);
      expect(roomManager.roomExists("room1")).toBe(false);

      // Force the state the ordering constraint normally rules out: a
      // stale grace entry for a room that is gone.
      disconnectManager.markDisconnected("room1", "voter", () => {});
      reset();

      const returning = fakeSocket("room1", "voter");
      membership.arrive(returning);

      expect(roomManager.roomExists("room1")).toBe(true);
      expect(roomManager.getAdmin("room1")).toBe("voter");
      expect(disconnectManager.isDisconnected("room1", "voter")).toBe(false);
    });
  });

  describe("same-tab reconnect", () => {
    test("a same-session arrival while the old socket is registered takes over its seat", () => {
      const { roomManager, connectionManager, calls, connect, reset } = setup();
      connect("admin");
      // A dead peer: the server never hears this socket's close on its own.
      const old = connect("voter", undefined, { session: "tab-1", holdClose: true });
      reset();

      const takeover = connect("voter", undefined, { session: "tab-1" });

      expect(connectionManager.getConnection("room1", "voter")).toBe(takeover);
      expect(takeover.subscribed).toEqual(["room1"]);
      expect(old.closed).toEqual({ code: 1000, reason: CloseReason.Superseded });
      // Presence never lapsed, so the room hears nothing.
      expect(calls).toEqual([
        { to: "reply", ws: takeover, msg: expect.objectContaining({ type: "joinRoomSuccess" }) },
      ]);
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(true);
    });

    test("the superseded socket's close, whenever it lands, is silent", () => {
      const { connectionManager, calls, connect, reset, pendingCount } = setup();
      connect("admin");
      const old = connect("voter", undefined, { session: "tab-1", holdClose: true });
      const takeover = connect("voter", undefined, { session: "tab-1" });
      reset();

      old.deliverClose();

      expect(connectionManager.getConnection("room1", "voter")).toBe(takeover);
      expect(pendingCount()).toBe(0);
      expect(calls).toEqual([]);
    });

    test("a different-session arrival under a live name is closed with UsernameTaken", () => {
      const { connectionManager, calls, connect, reset } = setup();
      connect("admin");
      const original = connect("voter", undefined, { session: "tab-1" });
      reset();

      const other = connect("voter", undefined, { session: "tab-2" });

      expect(other.closed?.code).toBe(CloseCode.UsernameTaken);
      expect(original.closed).toBeUndefined();
      expect(connectionManager.getConnection("room1", "voter")).toBe(original);
      expect(calls).toEqual([]);
    });

    test("an arrival with no session never takes over, even if the holder has none", () => {
      const { connectionManager, connect } = setup();
      connect("admin");
      const original = connect("voter");

      const other = connect("voter");

      expect(other.closed?.code).toBe(CloseCode.UsernameTaken);
      expect(connectionManager.getConnection("room1", "voter")).toBe(original);
    });

    test("a Grace-period reconnect with a new session succeeds and records that session", () => {
      const { connectionManager, calls, connect, reset } = setup();
      connect("admin");
      const voter = connect("voter", undefined, { session: "tab-1" });
      voter.close(1006, "");
      reset();

      const reopened = connect("voter", undefined, { session: "tab-2" });

      expect(connectionManager.getConnection("room1", "voter")).toBe(reopened);
      expect(calls).toEqual([
        { to: "reply", ws: reopened, msg: expect.objectContaining({ type: "joinRoomSuccess" }) },
        {
          to: "roomExcept",
          sender: reopened,
          msg: { type: "userReconnected", data: { username: "voter" } },
        },
      ]);

      // The new session is now the member's: it takes over, the old one is refused.
      const sameTab = connect("voter", undefined, { session: "tab-2" });
      expect(reopened.closed).toEqual({ code: 1000, reason: CloseReason.Superseded });
      expect(connectionManager.getConnection("room1", "voter")).toBe(sameTab);

      const oldTab = connect("voter", undefined, { session: "tab-1" });
      expect(oldTab.closed?.code).toBe(CloseCode.UsernameTaken);
    });
  });

  describe("depart", () => {
    test("a deliberate leave drops the member and tells the room", () => {
      const { roomManager, connectionManager, calls, connect, reset } = setup();
      connect("admin");
      const voter = connect("voter");
      reset();

      voter.close(1000, CloseReason.UserLeft);

      expect(roomManager.isUserInRoom("room1", "voter")).toBe(false);
      expect(connectionManager.isConnected("room1", "voter")).toBe(false);
      expect(calls).toEqual([
        { to: "room", roomId: "room1", msg: { type: "userLeft", data: { username: "voter" } } },
      ]);
    });

    test("an unexpected drop announces a disconnect and starts the grace period", () => {
      const { roomManager, calls, connect, reset, pendingCount } = setup();
      connect("admin");
      const voter = connect("voter");
      reset();

      voter.close(1006, "");

      // Still on the roster — absent, not gone.
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(true);
      expect(pendingCount()).toBe(1);
      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "userDisconnected", data: { username: "voter" } },
        },
      ]);
    });

    test("the grace period expiring removes the member and announces userLeft", () => {
      const { roomManager, calls, connect, reset, advance } = setup();
      connect("admin");
      const voter = connect("voter");
      reset();

      voter.close(1006, "");
      reset();

      advance(GRACE_MS - 1);
      expect(calls).toEqual([]);
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(true);

      advance(1);
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(false);
      expect(calls).toEqual([
        { to: "room", roomId: "room1", msg: { type: "userLeft", data: { username: "voter" } } },
      ]);
    });

    test("reconnecting before expiry cancels the timer and replays the snapshot", () => {
      const { roomManager, connectionManager, membership, calls, connect, reset, advance } =
        setup();
      connect("admin");
      const voter = connect("voter");
      reset();

      voter.close(1006, "");
      reset();

      const returning = fakeSocket("room1", "voter");
      membership.arrive(returning);

      expect(connectionManager.isConnected("room1", "voter")).toBe(true);
      expect(calls).toEqual([
        { to: "reply", ws: returning, msg: expect.objectContaining({ type: "joinRoomSuccess" }) },
        {
          to: "roomExcept",
          sender: returning,
          msg: { type: "userReconnected", data: { username: "voter" } },
        },
      ]);

      // The cancelled timer must not fire later.
      reset();
      advance(GRACE_MS * 2);
      expect(calls).toEqual([]);
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(true);
    });

    test("the admin leaving deliberately closes the room immediately", () => {
      const { roomManager, calls, connect, reset } = setup();
      const admin = connect("admin");
      connect("voter");
      reset();

      admin.close(1000, CloseReason.UserLeft);

      expect(roomManager.roomExists("room1")).toBe(false);
      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "roomClosed", data: { reason: ROOM_CLOSED } },
        },
      ]);
    });

    test("the admin leaving clears pending grace timers before the room goes", () => {
      const { calls, connect, reset, advance, pendingCount } = setup();
      const admin = connect("admin");
      const voter = connect("voter");
      reset();

      voter.close(1006, "");
      expect(pendingCount()).toBe(1);

      admin.close(1000, CloseReason.UserLeft);
      expect(pendingCount()).toBe(0);
      reset();

      // Nothing fires against the destroyed room.
      advance(GRACE_MS * 2);
      expect(calls).toEqual([]);
    });

    test("an absent admin's grace period expiring closes the room", () => {
      // transferAdmin can hand the role to a member who is currently in
      // the grace period, so the expiry path has to be able to end the
      // session — not just announce a userLeft into a room that is gone.
      const { roomManager, calls, connect, reset, advance } = setup();
      const admin = connect("admin");
      const voter = connect("voter");

      voter.close(1006, "");
      roomManager.transferAdmin("room1", "admin", "voter");
      admin.close(1000, CloseReason.UserLeft);
      reset();

      advance(GRACE_MS);

      expect(roomManager.roomExists("room1")).toBe(false);
      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "roomClosed", data: { reason: ROOM_CLOSED } },
        },
      ]);
    });

    test("a UsernameTaken close unwinds nothing", () => {
      const { connectionManager, membership, calls, connect, reset } = setup();
      connect("admin");
      reset();

      const dupe = fakeSocket("room1", "admin");
      membership.arrive(dupe);
      reset();

      membership.depart(dupe, CloseCode.UsernameTaken, "Username is already taken");

      // The original holder keeps their connection and their membership.
      expect(connectionManager.isConnected("room1", "admin")).toBe(true);
      expect(calls).toEqual([]);
    });

    test("an evicted member's close is silent — evict already told the room", () => {
      const { membership, calls, connect, reset } = setup();
      connect("admin");
      const voter = connect("voter");
      reset();

      membership.evict("room1", "admin", "voter");
      const afterEvict = calls.length;

      // The socket close fires depart; it must not announce a second time.
      voter.close(1000, CloseReason.RemovedByAdmin);

      expect(calls.length).toBe(afterEvict);
    });
  });

  describe("admin presence", () => {
    test("an admin's lost connection announces a disconnect and keeps the room", () => {
      const { roomManager, calls, connect, reset, pendingCount } = setup();
      const admin = connect("admin");
      const voter = connect("voter");
      reset();

      admin.close(1001, "");

      expect(roomManager.roomExists("room1")).toBe(true);
      expect(roomManager.getAdmin("room1")).toBe("admin");
      expect(voter.closed).toBeUndefined();
      expect(pendingCount()).toBe(1);
      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: { type: "userDisconnected", data: { username: "admin" } },
        },
      ]);
    });

    test("an admin reconnecting inside the grace period gets the room back as admin", () => {
      const { roomManager, calls, connect, reset, pendingCount } = setup();
      const admin = connect("admin");
      connect("voter");
      roomManager.submitVote("room1", "voter", "5");
      roomManager.setVoteLock("room1", "admin", true);
      roomManager.setVoteVisibility("room1", "admin", true);
      admin.close(1006, "");
      reset();

      const returning = connect("admin");

      expect(pendingCount()).toBe(0);
      expect(calls).toContainEqual({
        to: "reply",
        ws: returning,
        msg: expect.objectContaining({
          type: "joinRoomSuccess",
          data: expect.objectContaining({
            admin: "admin",
            participants: { admin: null, voter: "5" },
            locked: true,
            revealed: true,
          }),
        }),
      });
      expect(calls).toContainEqual({
        to: "roomExcept",
        sender: returning,
        msg: { type: "userReconnected", data: { username: "admin" } },
      });
    });

    test("an admin's grace period expiring closes the room", () => {
      const { roomManager, calls, connect, reset, advance } = setup();
      const admin = connect("admin");
      const voter = connect("voter");
      admin.close(1006, "");
      reset();

      advance(GRACE_MS);

      expect(roomManager.roomExists("room1")).toBe(false);
      expect(voter.closed).toEqual({ code: 1000, reason: CloseReason.RoomClosed });
      expect(calls).toEqual([
        { to: "room", roomId: "room1", msg: { type: "roomClosed", data: { reason: ROOM_CLOSED } } },
      ]);
    });
  });

  describe("stale sockets", () => {
    test("a late close of an earlier socket leaves the member's new registration intact", () => {
      const { roomManager, connectionManager, calls, connect, reset } = setup();
      const admin = connect("admin");
      // The server still holds voter's old socket; its close arrives late.
      const oldSocket = connect("voter", undefined, { holdClose: true });

      admin.close(1000, CloseReason.UserLeft);
      connect("admin");
      const newSocket = connect("voter");
      reset();

      oldSocket.deliverClose(1006, "");

      expect(connectionManager.getConnection("room1", "voter")).toBe(newSocket);
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(true);
      expect(calls).toEqual([]);
    });

    test("a late close of an earlier socket does not close the room its member re-created", () => {
      const { roomManager, connectionManager, calls, connect, reset } = setup();
      const admin = connect("admin");
      const oldSocket = connect("voter", undefined, { holdClose: true });

      admin.close(1000, CloseReason.UserLeft);
      const newSocket = connect("voter");
      expect(roomManager.getAdmin("room1")).toBe("voter");
      reset();

      oldSocket.deliverClose(1006, "");

      expect(roomManager.roomExists("room1")).toBe(true);
      expect(roomManager.getAdmin("room1")).toBe("voter");
      expect(connectionManager.getConnection("room1", "voter")).toBe(newSocket);
      expect(calls).toEqual([]);
    });

    test("a late close never creates a grace entry for a non-member", () => {
      const { disconnectManager, calls, connect, reset, pendingCount } = setup();
      const admin = connect("admin");
      const oldSocket = connect("voter", undefined, { holdClose: true });

      admin.close(1000, CloseReason.UserLeft);
      reset();

      oldSocket.deliverClose(1006, "");

      expect(disconnectManager.isDisconnected("room1", "voter")).toBe(false);
      expect(pendingCount()).toBe(0);
      expect(calls).toEqual([]);
    });
  });

  describe("room closing", () => {
    test("closes every remaining socket with Room closed and drops the room's registry entry", () => {
      const { connectionManager, connect } = setup();
      const admin = connect("admin");
      const voter = connect("voter");
      const watcher = connect("watcher", "spectator");

      admin.close(1000, CloseReason.UserLeft);

      expect(voter.closed).toEqual({ code: 1000, reason: CloseReason.RoomClosed });
      expect(watcher.closed).toEqual({ code: 1000, reason: CloseReason.RoomClosed });
      expect(connectionManager.forRoom("room1")).toEqual([]);
      expect(connectionManager.connectionCount()).toBe(0);
    });

    test("an absent admin's grace expiry also closes the remaining sockets", () => {
      const { roomManager, connectionManager, connect, advance } = setup();
      const admin = connect("admin");
      const voter = connect("voter");
      const other = connect("other");

      voter.close(1006, "");
      roomManager.transferAdmin("room1", "admin", "voter");
      admin.close(1000, CloseReason.UserLeft);
      advance(GRACE_MS);

      expect(roomManager.roomExists("room1")).toBe(false);
      expect(other.closed).toEqual({ code: 1000, reason: CloseReason.RoomClosed });
      expect(connectionManager.forRoom("room1")).toEqual([]);
    });
  });

  describe("evict", () => {
    test("removes a connected member: notify them, close them, tell the room", () => {
      const { roomManager, connectionManager, membership, calls, connect, reset } = setup();
      connect("admin");
      const voter = connect("voter");
      reset();

      membership.evict("room1", "admin", "voter");

      expect(roomManager.isUserInRoom("room1", "voter")).toBe(false);
      expect(voter.closed).toEqual({ code: 1000, reason: CloseReason.RemovedByAdmin });
      expect(connectionManager.isConnected("room1", "voter")).toBe(false);
      expect(calls).toEqual([
        {
          to: "user",
          roomId: "room1",
          username: "voter",
          msg: { type: "youWereRemoved", data: { removedBy: "admin" } },
        },
        {
          to: "room",
          roomId: "room1",
          msg: {
            type: "participantRemoved",
            data: { removedBy: "admin", participant: "voter" },
          },
        },
      ]);
    });

    test("evicting a member inside the grace period cancels their timer", () => {
      const { roomManager, membership, calls, connect, reset, advance, pendingCount } = setup();
      connect("admin");
      const voter = connect("voter");
      reset();

      voter.close(1006, "");
      expect(pendingCount()).toBe(1);
      reset();

      membership.evict("room1", "admin", "voter");

      expect(roomManager.isUserInRoom("room1", "voter")).toBe(false);
      expect(pendingCount()).toBe(0);
      // The room hears about it now, not 30s from now.
      expect(calls).toEqual([
        {
          to: "room",
          roomId: "room1",
          msg: {
            type: "participantRemoved",
            data: { removedBy: "admin", participant: "voter" },
          },
        },
      ]);

      // And the cancelled timer never reports a stale userLeft.
      reset();
      advance(GRACE_MS * 2);
      expect(calls).toEqual([]);
    });

    test("a removed member's same-session arrival is refused with youWereRemoved and not registered", () => {
      const { roomManager, connectionManager, membership, calls, connect, reset } = setup();
      connect("admin");
      const voter = connect("voter", undefined, { session: "tab-1" });
      voter.close(1006, "");
      membership.evict("room1", "admin", "voter");
      reset();

      const returning = connect("voter", undefined, { session: "tab-1" });

      expect(returning.closed).toEqual({ code: 1000, reason: CloseReason.RemovedByAdmin });
      expect(returning.subscribed).toEqual([]);
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(false);
      expect(connectionManager.isConnected("room1", "voter")).toBe(false);
      // Only the removed tab hears about it; the room was told once already.
      expect(calls).toEqual([
        {
          to: "reply",
          ws: returning,
          msg: { type: "youWereRemoved", data: { removedBy: "admin" } },
        },
      ]);
    });

    test("a different-session arrival under a removed name joins fresh", () => {
      const { roomManager, connectionManager, membership, calls, connect, reset } = setup();
      connect("admin");
      const voter = connect("voter", undefined, { session: "tab-1" });
      voter.close(1006, "");
      membership.evict("room1", "admin", "voter");
      reset();

      const rejoin = connect("voter", undefined, { session: "tab-2" });

      expect(rejoin.closed).toBeUndefined();
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(true);
      expect(connectionManager.getConnection("room1", "voter")).toBe(rejoin);
      expect(calls.map((c) => ("msg" in c ? c.msg.type : c.to))).toEqual([
        "userJoined",
        "joinRoomSuccess",
      ]);
    });

    test("an arrival with no session under a removed name joins fresh", () => {
      const { roomManager, membership, connect } = setup();
      connect("admin");
      const voter = connect("voter", undefined, { session: "tab-1" });
      voter.close(1006, "");
      membership.evict("room1", "admin", "voter");

      const rejoin = connect("voter");

      expect(rejoin.closed).toBeUndefined();
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(true);
    });

    test("after the removal memory expires, a same-session arrival joins fresh", () => {
      const { roomManager, membership, connect, advance } = setup();
      connect("admin");
      const voter = connect("voter", undefined, { session: "tab-1" });
      voter.close(1006, "");
      membership.evict("room1", "admin", "voter");

      advance(GRACE_MS - 1);
      const tooSoon = connect("voter", undefined, { session: "tab-1" });
      expect(tooSoon.closed?.reason).toBe(CloseReason.RemovedByAdmin);

      advance(1);
      const later = connect("voter", undefined, { session: "tab-1" });

      expect(later.closed).toBeUndefined();
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(true);
    });

    test("a connected member's removal is remembered against their session too", () => {
      const { roomManager, membership, connect } = setup();
      connect("admin");
      connect("voter", undefined, { session: "tab-1" });
      membership.evict("room1", "admin", "voter");

      const returning = connect("voter", undefined, { session: "tab-1" });

      expect(returning.closed?.reason).toBe(CloseReason.RemovedByAdmin);
      expect(roomManager.isUserInRoom("room1", "voter")).toBe(false);
    });

    test("room closing clears the removal memory", () => {
      const { roomManager, membership, connect, pendingCount } = setup();
      const admin = connect("admin");
      const voter = connect("voter", undefined, { session: "tab-1" });
      voter.close(1006, "");
      membership.evict("room1", "admin", "voter");

      admin.close(1000, CloseReason.UserLeft);
      expect(pendingCount()).toBe(0);

      // A room re-created under the same id doesn't inherit the removal.
      const returning = connect("voter", undefined, { session: "tab-1" });

      expect(returning.closed).toBeUndefined();
      expect(roomManager.getAdmin("room1")).toBe("voter");
    });

    test("a removed member is announced once, with no later userLeft", () => {
      const { membership, calls, connect, advance } = setup();
      connect("admin");
      const voter = connect("voter", undefined, { session: "tab-1" });
      voter.close(1006, "");
      membership.evict("room1", "admin", "voter");
      connect("voter", undefined, { session: "tab-1" });

      advance(GRACE_MS * 2);

      const roomMessages = calls.filter((c) => c.to === "room" || c.to === "roomExcept");
      const about = roomMessages.map((c) => c.msg.type);
      expect(about.filter((t) => t === "participantRemoved")).toHaveLength(1);
      expect(about).not.toContain("userLeft");
      expect(about.filter((t) => t === "userJoined")).toHaveLength(2);
    });

    test("throws when the actor is not the admin, leaving the roster untouched", () => {
      const { roomManager, membership, calls, connect, reset } = setup();
      connect("admin");
      connect("voter");
      reset();

      expect(() => membership.evict("room1", "voter", "admin")).toThrow(
        "Only the admin can remove participants",
      );
      expect(roomManager.isUserInRoom("room1", "admin")).toBe(true);
      expect(calls).toEqual([]);
    });

    test("throws when the target is not in the room", () => {
      const { membership, connect, reset } = setup();
      connect("admin");
      reset();

      expect(() => membership.evict("room1", "admin", "ghost")).toThrow(
        "Participant not found in room",
      );
    });
  });
});
