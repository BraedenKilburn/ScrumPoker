import type { ServerWebSocket } from "bun";
import { CloseCode, CloseReason, type WebSocketData } from "@shared/types";
import type { RoomManager } from "./roomManager";
import type { RoomBroadcaster } from "./roomBroadcaster";
import type { ConnectionManager } from "./connectionManager";
import type { DisconnectManager } from "./disconnectManager";
import { joinRoomSuccessMessage } from "./roomSnapshots";

type Socket = ServerWebSocket<WebSocketData>;

export type RoomMembershipDeps = {
  roomManager: RoomManager;
  connectionManager: ConnectionManager;
  disconnectManager: DisconnectManager;
  broadcaster: RoomBroadcaster;
  /** Overridable so tests can assert expiry without a long fake advance. */
  gracePeriodMs?: number;
};

/**
 * How a member enters and leaves a room. Membership (a name on the room
 * roster) and presence (a live socket) are separate facts, and the grace
 * period is exactly the state where they disagree — keeping both here is
 * what lets the roster, the connection registry and the disconnect
 * registry stay consistent without callers sequencing them by hand.
 *
 * Charter: membership transitions only. Voting, decks and reactions are
 * the ClientMessageHandler's business.
 */
export function createRoomMembership(deps: RoomMembershipDeps) {
  const {
    roomManager,
    connectionManager,
    disconnectManager,
    broadcaster,
    gracePeriodMs = 30_000,
  } = deps;

  /**
   * Why a socket closed, decoded from the close frame. The reason is
   * checked before the role: only a deliberate leave by the admin ends the
   * room at once, while an admin who merely lost their connection gets the
   * grace period like anyone else. Callers check socket identity first, so
   * a stale socket never gets this far.
   */
  type DepartureReason = "usernameTaken" | "superseded" | "evicted" | "left" | "lost";

  function classify(code: number, reason: string): DepartureReason {
    if (code === CloseCode.UsernameTaken) return "usernameTaken";
    if (reason === CloseReason.Superseded) return "superseded";
    if (reason === CloseReason.RemovedByAdmin) return "evicted";
    if (reason === CloseReason.UserLeft) return "left";
    return "lost";
  }

  /**
   * Drop from the roster and tell the room what happened to it. Losing
   * the admin ends the session, so that case announces `roomClosed`
   * instead of `userLeft` — including when the admin's grace period is
   * what expired, whether the admin dropped or `transferAdmin` handed the
   * role to a member who was already absent.
   */
  function removeAndAnnounce(roomId: string, username: string): void {
    const { destroyed } = roomManager.leaveRoom(roomId, username);

    if (!destroyed) {
      broadcaster.toRoom(roomId, { type: "userLeft", data: { username } });
      return;
    }

    closeRoom(roomId);
  }

  /**
   * End a room: tell everyone, then close every socket still attached and
   * drop its registry entry, so nothing from it (a late close, a stray
   * broadcast) reaches a room later re-created under the same id. Grace
   * timers must never outlive the room they would fire against either.
   */
  function closeRoom(roomId: string): void {
    broadcaster.toRoom(roomId, {
      type: "roomClosed",
      data: { reason: "The room has closed" },
    });
    connectionManager.closeRoom(roomId, CloseReason.RoomClosed);
    disconnectManager.clearRoom(roomId);
  }

  /**
   * The member's live socket, when the arriving socket is the same tab:
   * the tab reconnected while the server still holds its old (often dead)
   * socket. Null otherwise; a missing session never matches.
   */
  function sameTabSocket(ws: Socket): Socket | null {
    const { roomId, username, session } = ws.data;
    if (!session || connectionManager.sessionOf(roomId, username) !== session) return null;
    return connectionManager.getConnection(roomId, username) ?? null;
  }

  /**
   * A socket opened for a member: the removed tab's own reconnect
   * (refused), a takeover of the same tab's live seat, a reconnect inside
   * the grace period, or a fresh join. A grace entry is honoured only
   * while its member is still on the roster — a reconnect into a destroyed
   * room is treated as a fresh join, which recreates the room.
   */
  function arrive(ws: Socket): void {
    const { roomId, username, session } = ws.data;

    // The removed tab's own automatic reconnect: tell it why, and keep it
    // out. A different session under the name is a deliberate fresh join.
    const removedBy = disconnectManager.removedBy(roomId, username, session);
    if (removedBy) {
      broadcaster.reply(ws, { type: "youWereRemoved", data: { removedBy } });
      ws.close(1000, CloseReason.RemovedByAdmin);
      return;
    }

    const old = sameTabSocket(ws);
    if (old) {
      // Register first, so the old socket's close lands as a stale one.
      ws.subscribe(roomId);
      connectionManager.registerConnection(roomId, username, ws);
      old.close(1000, CloseReason.Superseded);

      // Presence never lapsed, so the room hears nothing.
      broadcaster.reply(ws, joinRoomSuccessMessage(roomId, roomManager, username));
      return;
    }

    // Only a roster member's grace entry is honoured; isUserInRoom also
    // implies the room still exists.
    if (
      disconnectManager.isDisconnected(roomId, username) &&
      roomManager.isUserInRoom(roomId, username)
    ) {
      disconnectManager.cancelDisconnect(roomId, username);

      ws.subscribe(roomId);
      connectionManager.registerConnection(roomId, username, ws);

      broadcaster.reply(ws, joinRoomSuccessMessage(roomId, roomManager, username));
      broadcaster.toRoomExcept(ws, { type: "userReconnected", data: { username } });
      return;
    }

    // A stale grace entry for a room that no longer exists would keep the
    // member out of the fresh join below.
    disconnectManager.cancelDisconnect(roomId, username);

    try {
      roomManager.joinRoom(roomId, username, ws.data.deck, ws.data.role, ws.data.avatar);
    } catch (error) {
      ws.close(CloseCode.UsernameTaken, (error as Error).message);
      return;
    }

    ws.subscribe(roomId);
    connectionManager.registerConnection(roomId, username, ws);

    // Role and avatar come from room state, not the query params, so the
    // broadcast matches what joinRoom actually recorded.
    const avatar = roomManager.getAvatar(roomId, username);
    broadcaster.toRoomExcept(ws, {
      type: "userJoined",
      data: {
        username,
        role: roomManager.isSpectator(roomId, username) ? "spectator" : "voter",
        ...(avatar ? { avatar } : {}),
      },
    });

    broadcaster.reply(ws, joinRoomSuccessMessage(roomId, roomManager, username));
  }

  /** A socket closed. The reason decides whether the member is gone,
   *  merely absent, or already accounted for. */
  function depart(ws: Socket, code: number, reason: string): void {
    const { roomId, username } = ws.data;
    if (!roomId || !username) return;

    // Socket identity first: only the member's current socket can change
    // their presence or membership. A late close from a socket that was
    // replaced, or that belonged to a room which has since ended, changes
    // nothing — not the registry, not the roster, no announcement.
    if (connectionManager.getConnection(roomId, username) !== ws) return;

    const departure = classify(code, reason);

    // The join was rejected before the connection was ever registered,
    // so there is nothing to unwind.
    if (departure === "usernameTaken") return;

    connectionManager.removeConnection(roomId, username, ws);

    switch (departure) {
      case "left":
        // One operation: leave the roster, tell the room. Whether that
        // ends the session (the admin left) is the roster's answer.
        removeAndAnnounce(roomId, username);
        return;

      case "evicted":
        // evict() already dropped them from the roster and told the room.
        return;

      case "superseded":
        // The takeover already happened; the socket-identity guard above
        // normally stops this close before it gets here.
        return;

      case "lost":
        // Admin included: the seat and the role are held for the grace
        // period, and only its expiry ends the room. A grace period only
        // ever holds a seat that exists.
        if (!roomManager.isUserInRoom(roomId, username)) return;

        broadcaster.toRoom(roomId, { type: "userDisconnected", data: { username } });

        disconnectManager.markDisconnected(
          roomId,
          username,
          () => removeAndAnnounce(roomId, username),
          { gracePeriodMs, session: ws.data.session },
        );
        return;
    }
  }

  /**
   * The admin removes a member. Throws on an unauthorized or unknown
   * target — the ClientMessageHandler turns that into an error reply.
   *
   * Cancelling any pending grace entry is what keeps a removed member
   * from being announced twice: without it their timer still fires and
   * reports a userLeft for someone already gone.
   *
   * The removed tab's session is remembered for one grace-period length,
   * so its own automatic reconnect is refused instead of rejoining.
   */
  function evict(roomId: string, actor: string, target: string): void {
    roomManager.removeParticipant(roomId, actor, target);

    const session =
      connectionManager.sessionOf(roomId, target) ??
      disconnectManager.absentSession(roomId, target);
    disconnectManager.cancelDisconnect(roomId, target);
    disconnectManager.rememberRemoval(roomId, target, session, actor, gracePeriodMs);

    // A member inside the grace period has no socket to notify or close,
    // but the room still hears about it now rather than 30s from now.
    if (connectionManager.isConnected(roomId, target)) {
      broadcaster.toUser(roomId, target, {
        type: "youWereRemoved",
        data: { removedBy: actor },
      });
      connectionManager.closeConnection(roomId, target, CloseReason.RemovedByAdmin);
    }

    broadcaster.toRoom(roomId, {
      type: "participantRemoved",
      data: { removedBy: actor, participant: target },
    });
  }

  return { arrive, depart, evict };
}

export type RoomMembership = ReturnType<typeof createRoomMembership>;
