/**
 * A user's point estimation.
 * If the vote is not set, it is null; otherwise, it is a string
 * (e.g., "3", "5", "?", etc.)
 */
export type Vote = string | null;

/**
 * The estimation deck presets a room can use. Shared between the
 * frontend (to render the hand) and the backend (to validate votes).
 * "?" is the off-scale "unknown" token present in every deck.
 */
export const deckIds = ["fibonacci", "tshirt", "powers2", "linear"] as const;
export type DeckId = (typeof deckIds)[number];

export type Deck = {
  id: DeckId;
  label: string;
  hint: string;
  cards: readonly string[];
};

export const decks: Record<DeckId, Deck> = {
  fibonacci: {
    id: "fibonacci",
    label: "Fibonacci",
    hint: "1 · 2 · 3 · 5 · 8 · 13 …",
    cards: ["?", "1", "2", "3", "5", "8", "13", "21", "40"],
  },
  tshirt: {
    id: "tshirt",
    label: "T-shirt",
    hint: "XS · S · M · L · XL",
    cards: ["?", "XS", "S", "M", "L", "XL"],
  },
  powers2: {
    id: "powers2",
    label: "Powers of 2",
    hint: "1 · 2 · 4 · 8 · 16 …",
    cards: ["?", "1", "2", "4", "8", "16", "32", "64"],
  },
  linear: {
    id: "linear",
    label: "Linear",
    hint: "1 through 10",
    cards: ["?", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
  },
};

export const defaultDeckId: DeckId = "fibonacci";

/**
 * Tokens that sit off the estimation scale (unknowns / abstentions) in
 * any deck that includes them — excluded from ranking, sorting, and
 * stats. Single source for every consumer of "is this card special?".
 */
const specialTokens: readonly string[] = ["?", "∞", "☕", "½"];

/**
 * Whether a card sits off the estimation scale.
 */
export function isSpecialToken(value: string): boolean {
  return specialTokens.includes(value);
}

/**
 * Type guard: whether an arbitrary string is a valid deck id.
 */
export function isDeckId(value: string): value is DeckId {
  return (deckIds as readonly string[]).includes(value);
}

/**
 * Whether a vote value is a valid card in the given deck.
 */
export function isVoteForDeck(deckId: DeckId, value: string): boolean {
  return decks[deckId].cards.includes(value);
}

/**
 * The deliberately small reaction set available in a room. Keeping this
 * shared lets the frontend render the picker while the backend validates
 * every incoming reaction against the same allowlist.
 */
export const reactionEmojis = ["👍", "🎉", "🤔", "👀", "⏳", "☕"] as const;
export type ReactionEmoji = (typeof reactionEmojis)[number];

export function isReactionEmoji(value: unknown): value is ReactionEmoji {
  return typeof value === "string" && (reactionEmojis as readonly string[]).includes(value);
}

/**
 * Year-round suggestions for the avatar picker. Members may wear any single
 * emoji (see `isAvatarEmoji`); these, plus whatever is in season
 * (`./seasonalAvatars`), are just the ones a click away.
 */
export const avatarEmojis = [
  "🦊",
  "🐼",
  "🐸",
  "🐙",
  "🦉",
  "🦄",
  "🐝",
  "🐧",
  "🐳",
  "🦖",
  "🍄",
  "🔥",
  "🚀",
  "🎲",
  "🍕",
] as const;
/** A single emoji a member wears on their seat instead of their initials. */
export type AvatarEmoji = string;

/**
 * Generous cap on an emoji's length: the longest standard sequences
 * (a couple with two skin tones) are under 20 UTF-16 code units.
 */
const maxAvatarLength = 32;

/** Exactly one emoji from Unicode's recommended (RGI) set: no text, no pairs, no stray characters. */
const singleEmoji = /^\p{RGI_Emoji}$/v;

export function isAvatarEmoji(value: unknown): value is AvatarEmoji {
  return typeof value === "string" && value.length <= maxAvatarLength && singleEmoji.test(value);
}

/**
 * A participant's role in the room. Voters play cards and count toward
 * the X/Y voted tally; spectators are present but structurally out of
 * the vote — no card slot, no vote entry, never counted.
 */
export const participantRoles = ["voter", "spectator"] as const;
export type ParticipantRole = (typeof participantRoles)[number];

export function isParticipantRole(value: string): value is ParticipantRole {
  return (participantRoles as readonly string[]).includes(value);
}

/**
 * Room ids are case- and whitespace-insensitive: `Sprint42` and
 * `sprint42 ` name the same room. Every entry point normalizes through
 * here — the HTTP existence probe and the socket upgrade must agree, or a
 * room can exist under one spelling while the probe reports it missing
 * under another, and two people "in the same room" never meet.
 */
export function normalizeRoomId(raw: string): string {
  return raw.trim().toLowerCase();
}

export type WebSocketData = {
  /** Always normalized — see {@link normalizeRoomId}. */
  roomId: string;
  username: string;
  /** Deck chosen at creation — only meaningful for the room creator's connection. */
  deck?: DeckId;
  /** Role chosen at join — defaults to voter when absent. */
  role?: ParticipantRole;
  /** Emoji avatar chosen on this device — initials when absent. */
  avatar?: AvatarEmoji;
  /**
   * The tab's session id, from the `session` query param. Not
   * authentication: it only tells "this tab again" from "someone else with
   * this name". Absent (a tab opened before it existed) never matches.
   */
  session?: string;
};

// ── Close frame contract ──

/**
 * The close frame is part of the wire contract: the backend classifies a
 * departure from the code and reason it arrives with, so both sides must
 * agree on the exact strings. A silent typo here reclassifies a clean
 * leave as an unexpected drop (a 30s ghost in the room), which is why
 * these are constants rather than literals at each site.
 */
export const CloseReason = {
  /** The member chose to leave — no grace period. */
  UserLeft: "User left room",
  /** The admin removed them; the room was already told. */
  RemovedByAdmin: "Removed by admin",
  /** The room ended; the server closes every socket still attached to it. Never reconnect. */
  RoomClosed: "Room closed",
  /** The same tab reconnected and took over this socket's seat. Never reconnect. */
  Superseded: "Superseded",
} as const;

export type CloseReason = (typeof CloseReason)[keyof typeof CloseReason];

export const CloseCode = {
  Unknown: 4000,
  /** The username is already taken in this room; the client must not retry. */
  UsernameTaken: 4001,
} as const;

export type CloseCode = (typeof CloseCode)[keyof typeof CloseCode];

// ── Client → Server messages ──
//
// These describe messages that have already been validated at the
// backend's inbound seam (`clientMessageParser`). Values drawn from a
// closed set are typed as that set, because the door checks membership
// before anything downstream sees the message. `vote` stays a plain
// string: whether a card belongs to the room's deck depends on room
// state, so only the domain can answer it.

export type SubmitVoteMessage = {
  type: "submitVote";
  /**
   * An absent `vote` retracts: `{"type":"submitVote","data":{}}`.
   * `round` is the room round the vote was cast in; a vote from an
   * earlier round is dropped. An absent `round` means the current round
   * (clients from before rounds existed).
   */
  data: { vote?: string; round?: number };
};

export type RevealVotesMessage = {
  type: "revealVotes";
};

export type HideVotesMessage = {
  type: "hideVotes";
};

export type ClearVotesMessage = {
  type: "clearVotes";
};

export type LockVotesMessage = {
  type: "lockVotes";
};

export type UnlockVotesMessage = {
  type: "unlockVotes";
};

export type TransferAdminMessage = {
  type: "transferAdmin";
  data: { newAdmin: string };
};

export type RemoveParticipantMessage = {
  type: "removeParticipant";
  data: { participant: string };
};

export type ChangeDeckMessage = {
  type: "changeDeck";
  data: { deck: DeckId };
};

export type SendReactionMessage = {
  type: "sendReaction";
  /** `target` throws it at one member; absent, it goes to the whole room. */
  data: { emoji: ReactionEmoji; target?: string };
};

export type ClientMessage =
  | SubmitVoteMessage
  | RevealVotesMessage
  | HideVotesMessage
  | ClearVotesMessage
  | LockVotesMessage
  | UnlockVotesMessage
  | TransferAdminMessage
  | RemoveParticipantMessage
  | ChangeDeckMessage
  | SendReactionMessage;

// ── Server → Client messages ──

export type JoinRoomSuccessMessage = {
  type: "joinRoomSuccess";
  data: {
    /** Voters and their (masked) votes — spectators never appear here. */
    participants: Record<string, string | null>;
    /** Usernames watching the room without voting. */
    spectators: string[];
    /** Emoji avatars by username; a member absent here shows initials. */
    avatars: Record<string, AvatarEmoji>;
    admin: string;
    locked: boolean;
    revealed: boolean;
    deck: DeckId;
    /** The room's current round; a vote carries it back. */
    round: number;
  };
};

export type UserJoinedMessage = {
  type: "userJoined";
  /** `avatar` is absent when the member shows initials. */
  data: { username: string; role: ParticipantRole; avatar?: AvatarEmoji };
};

export type UserLeftMessage = {
  type: "userLeft";
  data: { username: string };
};

export type UserVotedMessage = {
  type: "userVoted";
  data: { username: string; vote: string | null };
};

/**
 * Sent only to the voter, in answer to every `submitVote`: their vote as
 * the room recorded it once the server handled the message — accepted,
 * refused (votes locked) or dropped (stale round). `round` is the room's
 * round at that moment; the client adopts the reply only if it is still
 * in that round.
 */
export type OwnVoteMessage = {
  type: "ownVote";
  data: { vote: string | null; round: number };
};

/** Identity of a live room action, shared by every recipient; absent on snapshots.
 * Sequence is ordered within one server handler lifetime (stream).
 */
export type RoomAlertEvent = { stream: string; sequence: number; actor: string };

export type VoteStatusMessage = {
  event?: RoomAlertEvent;
  type: "voteStatus";
  data: { revealed: boolean; votes: Record<string, string | null>; round: number };
};

export type VotesClearedMessage = {
  event?: RoomAlertEvent;
  type: "votesCleared";
  /** `round` is the new round the clear started. */
  data: { clearedBy: string; round: number };
};

export type AdminTransferredMessage = {
  type: "adminTransferred";
  data: { newAdmin: string };
};

export type VoteLockStatusMessage = {
  type: "voteLockStatus";
  data: { locked: boolean };
};

export type ParticipantRemovedMessage = {
  type: "participantRemoved";
  data: { removedBy: string; participant: string };
};

export type YouWereRemovedMessage = {
  type: "youWereRemoved";
  data: { removedBy: string };
};

export type RoomClosedMessage = {
  type: "roomClosed";
  data: { reason: string };
};

export type NotificationMessage = {
  type: "notification";
  data: { details: string };
};

export type ErrorMessage = {
  type: "error";
  data: { message: string };
};

export type UserDisconnectedMessage = {
  type: "userDisconnected";
  data: { username: string };
};

export type UserReconnectedMessage = {
  type: "userReconnected";
  data: { username: string };
};

/**
 * Broadcast when the admin changes the room's deck. Implies the current
 * round's votes were cleared — clients treat it as "deck changed + round
 * reset" so no paired votesCleared broadcast is needed.
 */
export type DeckChangedMessage = {
  event?: RoomAlertEvent;
  type: "deckChanged";
  /** `round` is the new round the deck change started. */
  data: { deck: DeckId; round: number };
};

/**
 * A reaction is broadcast live and is never included in room snapshots.
 * The backend supplies `username` from the authenticated socket rather
 * than accepting it from the client.
 */
export type ReactionMessage = {
  type: "reaction";
  /** `target` is the member it was thrown at, and is always a current member. */
  data: { username: string; emoji: ReactionEmoji; target?: string };
};

/** Sent only to the participant whose reaction exceeded the live rate limit. */
export type ReactionRateLimitedMessage = {
  type: "reactionRateLimited";
  data: { retryAfterMs: number };
};

export type ServerMessage =
  | JoinRoomSuccessMessage
  | UserJoinedMessage
  | UserLeftMessage
  | UserVotedMessage
  | OwnVoteMessage
  | VoteStatusMessage
  | VotesClearedMessage
  | AdminTransferredMessage
  | VoteLockStatusMessage
  | ParticipantRemovedMessage
  | YouWereRemovedMessage
  | RoomClosedMessage
  | NotificationMessage
  | ErrorMessage
  | UserDisconnectedMessage
  | UserReconnectedMessage
  | DeckChangedMessage
  | ReactionMessage
  | ReactionRateLimitedMessage;
