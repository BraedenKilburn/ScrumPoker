import {
  CloseCode,
  CloseReason,
  type ClientMessage,
  type DeckId,
  type ReactionEmoji,
  type ServerMessage,
  type SubmitVoteMessage,
} from "@shared/types";

export type ConnectionStatus = "connected" | "disconnected" | "reconnecting" | "failed";

/**
 * The slice of the browser WebSocket this module actually uses. Narrowing
 * it to these members is the test seam: a fake socket can satisfy the
 * whole interface without a DOM, so the reconnect state machine below is
 * unit-testable with an injected `socketFactory`.
 */
export interface WebSocketLike {
  /** CONNECTING (0), OPEN (1), CLOSING (2) or CLOSED (3), as on the browser WebSocket. */
  readonly readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** The browser WebSocket's readyState values, named for this module and its fakes. */
export const SocketState = {
  CONNECTING: 0,
  OPEN: 1,
  CLOSING: 2,
  CLOSED: 3,
} as const;

export type SocketFactory = (url: URL) => WebSocketLike;

export interface RoomConnectionConfig {
  /** Where to connect. `updateUrl` replaces the URL replayed on reconnect. */
  url: URL;
  /** Every inbound server message — real, or synthetic like the failure `roomClosed`. */
  onMessage: (message: ServerMessage) => void;
  /** Connection lifecycle changes. */
  onStatus: (status: ConnectionStatus) => void;
  /** Defaults to a real WebSocket; tests inject a fake. */
  socketFactory?: SocketFactory;
  /** Defaults to the browser's own view of its network; tests inject a fake. */
  network?: Network;
}

export interface Network {
  isOffline(): boolean;
  /** Calls back whenever the device comes back online, until the returned stop is called. */
  onOnline(callback: () => void): () => void;
}

const browserNetwork: Network = {
  isOffline: () => navigator.onLine === false,
  onOnline: (callback) => {
    if (typeof window === "undefined") return () => {};
    window.addEventListener("online", callback);
    return () => window.removeEventListener("online", callback);
  },
};

/**
 * One live room connection. Owns the whole reconnect state machine —
 * jittered backoff, attempt cap, retry on coming back online,
 * intentional-close suppression, the username-taken, removed-by-admin,
 * room-closed and superseded close paths — behind named senders
 * and a small lifecycle surface. There is exactly one per room (a tab is
 * only ever in one room), so the session holds a single handle.
 */
export interface RoomConnection {
  submitVote(data: SubmitVoteMessage["data"]): void;
  revealVotes(): void;
  hideVotes(): void;
  lockVotes(): void;
  unlockVotes(): void;
  clearVotes(): void;
  changeDeck(deck: DeckId): void;
  sendReaction(emoji: ReactionEmoji, target?: string): void;
  transferAdmin(newAdmin: string): void;
  removeParticipant(participant: string): void;
  /** Close intentionally: no grace-period reconnect, sends the "User left room" reason. */
  disconnect(): void;
  /**
   * Replace the URL replayed by auto-reconnect. Room state lives only in
   * server memory, so a reconnect can recreate a destroyed room — the URL
   * it replays must carry the room's current settings, not connect-time ones.
   */
  updateUrl(url: URL): void;
}

const MAX_RECONNECT_ATTEMPTS = 6;
const BASE_DELAY_MS = 1000;
const OFFLINE_RETRY_MS = 15_000;
const SUPERSEDED_MESSAGE = "This room was opened in another tab";

export function createRoomConnection(config: RoomConnectionConfig): RoomConnection {
  const { onMessage, onStatus, network = browserNetwork } = config;
  const socketFactory: SocketFactory =
    config.socketFactory ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);

  let socket: WebSocketLike | null = null;
  let currentUrl = config.url;
  let intentionalClose = false;
  let reconnectAttempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  /** Terminal: nothing reconnects after this, so stop listening for the network. */
  function endConnection(status: ConnectionStatus) {
    stopListening();
    onStatus(status);
  }

  function attemptReconnect() {
    // Offline attempts are free: they can't succeed, and coming back online
    // retries at once. They still run, slowly, because browsers can report
    // offline wrongly.
    const offline = network.isOffline();
    if (!offline && reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      endConnection("failed");
      onMessage({ type: "roomClosed", data: { reason: "Unable to reconnect to the room" } });
      return;
    }

    onStatus("reconnecting");
    // Wait between half and all of the backoff, so a room that dropped
    // together doesn't come back all in one instant.
    const backoff = BASE_DELAY_MS * Math.pow(2, reconnectAttempts);
    const delay = offline ? OFFLINE_RETRY_MS : backoff * (0.5 + Math.random() / 2);
    if (!offline) reconnectAttempts++;

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (intentionalClose) return;
      openSocket(true);
    }, delay);
  }

  function openSocket(isReconnect: boolean) {
    socket = socketFactory(currentUrl);

    socket.onopen = () => {
      console.log(isReconnect ? "WebSocket reconnected" : "WebSocket connected");
      reconnectAttempts = 0;
      onStatus("connected");
    };

    socket.onmessage = (event) => {
      onMessage(JSON.parse(event.data as string));
    };

    socket.onclose = (event) => {
      console.log("WebSocket disconnected", event);

      if (intentionalClose) return;

      // Every close below ends this connection for good. Report it, so the
      // session's connected-only gating applies at once rather than
      // leaving a dead socket looking live.

      // Removed by admin comes with its own notification in the room view
      if (event.reason === CloseReason.RemovedByAdmin) {
        endConnection("disconnected");
        return;
      }

      // The room ended: its roomClosed message already sent the member Home.
      // Reconnecting would silently drop them into a re-created room.
      if (event.reason === CloseReason.RoomClosed) {
        endConnection("disconnected");
        return;
      }

      // This tab's own reconnect (or a copy of it) took over the seat.
      // Reconnecting would take it back, and the two would trade it forever.
      if (event.reason === CloseReason.Superseded) {
        endConnection("disconnected");
        onMessage({ type: "roomClosed", data: { reason: SUPERSEDED_MESSAGE } });
        return;
      }

      // Username taken — no reconnection
      if (event.code === CloseCode.UsernameTaken) {
        endConnection("disconnected");
        onMessage({ type: "roomClosed", data: { reason: event.reason ?? "Username is taken" } });
        return;
      }

      // Unexpected close — attempt reconnection
      onStatus("reconnecting");
      attemptReconnect();
    };

    socket.onerror = (event) => {
      console.error("WebSocket error:", event);
    };
  }

  // Sends only reach an open socket. While connecting (the browser would
  // throw InvalidStateError) or closed (it would drop the frame silently)
  // the message is dropped here; the session gates user actions on
  // `connected` so nothing meaningful is lost.
  function send(message: ClientMessage) {
    if (socket?.readyState !== SocketState.OPEN) return;
    socket.send(JSON.stringify(message));
  }

  // A pending retry may be many seconds away, or have been counting failures
  // from a network that wasn't there: start over from the shortest wait.
  const stopListening = network.onOnline(() => {
    reconnectAttempts = 0;
    if (!reconnectTimer) return;
    clearReconnectTimer();
    attemptReconnect();
  });

  // Open immediately on construction, the way connectWebSocket used to.
  openSocket(false);

  return {
    submitVote: (data) => send({ type: "submitVote", data }),
    revealVotes: () => send({ type: "revealVotes" }),
    hideVotes: () => send({ type: "hideVotes" }),
    lockVotes: () => send({ type: "lockVotes" }),
    unlockVotes: () => send({ type: "unlockVotes" }),
    clearVotes: () => send({ type: "clearVotes" }),
    changeDeck: (deck) => send({ type: "changeDeck", data: { deck } }),
    sendReaction: (emoji, target) =>
      send({ type: "sendReaction", data: { emoji, ...(target ? { target } : {}) } }),
    transferAdmin: (newAdmin) => send({ type: "transferAdmin", data: { newAdmin } }),
    removeParticipant: (participant) => send({ type: "removeParticipant", data: { participant } }),
    disconnect: () => {
      intentionalClose = true;
      stopListening();
      clearReconnectTimer();
      reconnectAttempts = 0;
      socket?.close(1000, CloseReason.UserLeft);
      socket = null;
    },
    updateUrl: (url) => {
      currentUrl = url;
    },
  };
}
