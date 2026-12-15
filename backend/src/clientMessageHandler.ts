import type { ServerWebSocket } from "bun";
import type {
  ClientMessage,
  RoomAlertEvent,
  SubmitVoteMessage,
  WebSocketData,
} from "@shared/types";
import type { RoomManager } from "./roomManager";
import type { RoomBroadcaster } from "./roomBroadcaster";
import type { ReactionRateLimiter } from "./reactionRateLimiter";
import type { RoomMembership } from "./roomMembership";
import { parseClientMessage } from "./clientMessageParser";
import { userVotedMessage, voteStatusMessage } from "./roomSnapshots";

type Socket = ServerWebSocket<WebSocketData>;

export type ClientMessageHandlerDeps = {
  roomManager: RoomManager;
  broadcaster: RoomBroadcaster;
  rateLimiter: ReactionRateLimiter;
  membership: RoomMembership;
};

/**
 * Dispatch for validated client messages: `handle(ws, raw)` parses,
 * dispatches, and owns the error path — it never throws. Every outcome is
 * a state change on the RoomManager paired with a broadcast, so tests
 * drive raw messages in and assert recorded broadcasts out.
 *
 * Shape validation happens in `clientMessageParser`, so `dispatch` reads
 * message fields without guarding them. What still throws here is the
 * domain rejecting an action — not a member, not the admin, votes locked
 * — and those messages are meant for the user.
 */
export function createClientMessageHandler(deps: ClientMessageHandlerDeps) {
  const { roomManager, broadcaster, rateLimiter, membership } = deps;

  const stream = crypto.randomUUID();
  let sequence = 0;
  const alertEvent = (actor: string): RoomAlertEvent => ({ stream, sequence: ++sequence, actor });

  // Personalized per member: a snapshot carries the recipient's own vote
  // unmasked, so it can't be one shared broadcast. Reveal and hide take
  // the same path so the audience isn't re-decided case by case.
  function sendVoteStatus(roomId: string, actor: string): void {
    const event = alertEvent(actor);
    broadcaster.toEachMember(roomId, (member) => ({
      ...voteStatusMessage(roomId, roomManager, member),
      event,
    }));
  }

  function recordVote(
    roomId: string,
    username: string,
    { vote, round }: SubmitVoteMessage["data"],
  ): void {
    // A vote cast before a reset (clear or deck change) belongs to a round
    // that is over; counting it would leak the previous story's estimate
    // into this one. Dropped without a broadcast — the voter's ownVote
    // reply carries the round it missed. An absent round means "current"
    // (tabs opened before rounds existed).
    if (round !== undefined && round < roomManager.getRoomRound(roomId)) return;

    roomManager.submitVote(roomId, username, vote ?? null);
    broadcaster.toRoom(roomId, userVotedMessage(roomId, username, roomManager));
  }

  // Voters only: a spectator or a socket no longer in the roster has no
  // recorded vote to confirm.
  function replyOwnVote(ws: Socket): void {
    const { roomId, username } = ws.data;
    if (!roomManager.isUserInRoom(roomId, username) || roomManager.isSpectator(roomId, username)) {
      return;
    }
    const vote = roomManager.voteSnapshot(roomId, username).get(username) ?? null;
    broadcaster.reply(ws, {
      type: "ownVote",
      data: { vote, round: roomManager.getRoomRound(roomId) },
    });
  }

  function dispatch(ws: Socket, msg: ClientMessage): void {
    const { roomId, username } = ws.data;

    switch (msg.type) {
      case "submitVote": {
        // Every exit answers the voter with the vote the room recorded for
        // them, so an optimistic hand that was refused or overtaken by a
        // reveal settles on the room's record. A refusal still gets its
        // error reply first.
        try {
          recordVote(roomId, username, msg.data);
        } catch (error) {
          replyError(ws, (error as Error).message);
        }
        replyOwnVote(ws);
        break;
      }

      case "sendReaction": {
        const { emoji, target } = msg.data;

        const rateLimit = rateLimiter.consume(ws);
        if (!rateLimit.allowed) {
          broadcaster.reply(ws, {
            type: "reactionRateLimited",
            data: { retryAfterMs: rateLimit.retryAfterMs },
          });
          break;
        }

        // Reactions are live-only: broadcast without touching room state.
        // The room audience includes the sender so every client follows
        // the same receive path; `username` comes from the authenticated
        // socket, never from the client payload.
        // A target who has since left loses the aim, not the reaction.
        const aimed = target !== undefined && roomManager.isUserInRoom(roomId, target);
        broadcaster.toRoom(roomId, {
          type: "reaction",
          data: { username, emoji, ...(aimed && { target }) },
        });
        break;
      }

      case "revealVotes":
        roomManager.setVoteVisibility(roomId, username, true);
        sendVoteStatus(roomId, username);
        break;

      case "hideVotes":
        roomManager.setVoteVisibility(roomId, username, false);
        sendVoteStatus(roomId, username);
        break;

      case "clearVotes":
        roomManager.clearVotes(roomId, username);
        roomManager.setVoteVisibility(roomId, username, false);
        broadcaster.toRoom(roomId, {
          type: "votesCleared",
          event: alertEvent(username),
          data: { clearedBy: username, round: roomManager.getRoomRound(roomId) },
        });
        break;

      case "transferAdmin":
        roomManager.transferAdmin(roomId, username, msg.data.newAdmin);
        broadcaster.toRoom(roomId, {
          type: "adminTransferred",
          data: { newAdmin: msg.data.newAdmin },
        });
        break;

      case "lockVotes":
        roomManager.setVoteLock(roomId, username, true);
        broadcaster.toRoom(roomId, { type: "voteLockStatus", data: { locked: true } });
        break;

      case "unlockVotes":
        roomManager.setVoteLock(roomId, username, false);
        broadcaster.toRoom(roomId, { type: "voteLockStatus", data: { locked: false } });
        break;

      case "changeDeck": {
        // The room audience includes the admin who changed it — one
        // receive path for everyone. A same-deck call is a no-op so an
        // accidental confirm can't wipe votes.
        const changed = roomManager.setDeck(roomId, username, msg.data.deck);
        if (changed) {
          broadcaster.toRoom(roomId, {
            type: "deckChanged",
            event: alertEvent(username),
            data: { deck: msg.data.deck, round: roomManager.getRoomRound(roomId) },
          });
        }
        break;
      }

      case "removeParticipant": {
        // Removal is a membership transition: it touches the roster, the
        // connection registry and any pending grace entry, so it lives
        // behind that seam. Authorization failures throw through to the
        // error reply below.
        membership.evict(roomId, username, msg.data.participant);
        break;
      }

      default: {
        // The parser only emits known types, so this is unreachable — but
        // it makes the compiler flag a new message type that nobody handled.
        const unhandled: never = msg;
        throw new Error(`Unhandled message type: ${JSON.stringify(unhandled)}`);
      }
    }
  }

  function replyError(ws: Socket, message: string): void {
    broadcaster.reply(ws, { type: "error", data: { message } });
  }

  function handle(ws: Socket, raw: string): void {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) return replyError(ws, parsed.reason);

    try {
      dispatch(ws, parsed.message);
    } catch (error) {
      replyError(ws, (error as Error).message);
    }
  }

  return { handle };
}
