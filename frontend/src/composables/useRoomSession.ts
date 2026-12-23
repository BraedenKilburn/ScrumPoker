import { roomLifetime } from "./roomLifetime";
import { computed, ref, inject, hasInjectionContext, onScopeDispose } from "vue";
import { useRoute, useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { useToast } from "primevue/usetoast";
import { decks, isDeckId, normalizeRoomId, type DeckId, type ServerMessage } from "@shared/types";
import { loadAvatar, saveAvatar } from "@/modules/avatarPreference";
import { sessionIdStorageKey, usernameKey } from "@/modules/constants";
import { readStored } from "@/modules/deviceStorage";
import {
  createRoomConnection,
  type ConnectionStatus,
  type RoomConnection,
} from "@/modules/roomConnection";
import { createRoomState } from "@/modules/roomState";
import { rememberRoomDeck } from "@/composables/useRecentRooms";
import { useReactions } from "@/composables/useReactions";
import { useRoomNotifications } from "@/composables/useRoomNotifications";
import type { NotificationBrowser } from "@/modules/notificationBrowser";
import { useSoundCues } from "@/composables/useSoundCues";
import type { useVoteInput } from "@/composables/useVoteInput";
import { useRootStore } from "@/stores/root";

type SessionOptions = {
  notificationBrowser?: NotificationBrowser;
  homeRoute?: string;
  onNotice?: (detail: string) => void;
};

export function useRoomSession(
  id: string,
  options: SessionOptions = {},
): ReturnType<typeof createSession> {
  const owner = hasInjectionContext() ? inject(roomLifetime, null) : null;
  if (!owner) return createSession(id, options);
  const session = owner.open(id, () => createSession(id, options));
  onScopeDispose(session.attachView(options));
  return session;
}

function createSession(id: string, options: SessionOptions) {
  const homeRoute = () => ({ name: options.homeRoute ?? "Home" });
  function attachView(view: SessionOptions) {
    options = view;
    return () => {
      if (options !== view) return;
      options = {};
      input?.dispose();
      input = undefined;
      adminSheetOpen.value = false;
    };
  }
  const toast = useToast();
  const router = useRouter();
  const route = useRoute();
  const store = useRootStore();
  const { username } = storeToRefs(store);
  // The session's one replica of the room. The switch below calls one
  // transition per message; the rules live in the room state.
  const room = createRoomState({ me: username });

  // Cues fire on incoming server messages. The switch below gates the
  // actor's votesCleared echo so self-initiated rounds stay silent.
  const { soundCuesEnabled, toggleSoundCues, playRevealCue, playNewRoundCue } = useSoundCues();

  const connectionStatus = ref<ConnectionStatus>("disconnected");
  const usernameModel = ref(readStored(usernameKey) ?? "");
  const copiedRoomLink = ref(false);
  const adminSheetOpen = ref(false);

  // The session owns the single room connection. Composables and views
  // receive the senders they need through the session rather than
  // importing them — the connection has no module-level home.
  let connection: RoomConnection | null = null;
  const reactions = useReactions({
    username,
    connectionStatus,
    sendReaction: (emoji, target) => connection?.sendReaction(emoji, target),
  });

  const socketUrl = import.meta.env.VITE_SOCKET_URL;
  if (!socketUrl) {
    throw new Error(
      "VITE_SOCKET_URL is not defined. Create frontend/.env from .env.sample and set the backend WebSocket URL.",
    );
  }

  const roomId = computed(() => normalizeRoomId(id ?? ""));
  const notifications = useRoomNotifications({
    roomId: roomId.value,
    username,
    connectionStatus,
    playCue: (kind) => (kind === "reveal" ? playRevealCue() : playNewRoundCue()),
    browser: options.notificationBrowser,
  });
  // Deck chosen at creation arrives as a `?deck=` route query; harmless
  // for joiners since the backend ignores it when the room exists.
  const pendingDeck = computed<DeckId | undefined>(() => {
    const queryDeck = route.query.deck;
    return typeof queryDeck === "string" && isDeckId(queryDeck) ? queryDeck : undefined;
  });
  // Role chosen before entering the room (`?role=spectator`); the welcome
  // dialog can flip it for direct-link joiners before connecting. After
  // joinRoomSuccess the server's spectator list is authoritative.
  const joinAsSpectator = ref(route.query.role === "spectator");
  // This tab's session id for the room: lets a reconnect take over its
  // own seat while the server still holds the old socket. Created on join,
  // kept across a reload, and forgotten on a deliberate leave.
  const sessionId = ref<string | null>(null);
  // The device's avatar, prefilled like the name; a direct-link joiner can
  // change it in the welcome dialog before connecting.
  const avatarModel = ref(loadAvatar());
  const wsUrl = computed(() => {
    const url = new URL(socketUrl);
    url.searchParams.append("roomId", roomId.value);
    url.searchParams.append("username", username.value);
    if (sessionId.value) url.searchParams.append("session", sessionId.value);
    if (avatarModel.value) url.searchParams.append("avatar", avatarModel.value);
    if (pendingDeck.value) url.searchParams.append("deck", pendingDeck.value);
    if (joinAsSpectator.value) url.searchParams.append("role", "spectator");
    return url;
  });
  const isMissingUsername = computed(() => !username.value);

  const isConnected = computed(() => connectionStatus.value === "connected");

  const canVote = computed(
    () => room.isVoter.value && isConnected.value && !room.votesLocked.value,
  );
  // Only the 3D route imports the keyboard handler and its card parsing rules.
  // The session still owns its lifetime and cancels it on room transitions.
  let input: ReturnType<typeof useVoteInput> | undefined;
  function enableVoteInput(create: typeof useVoteInput) {
    return (input ??= create({ canVote, points: room.points, vote }));
  }

  // Idempotent: a double submit of the join form must not open a second
  // connection — the server would refuse it as a taken name and the first
  // one would leak, still holding the name in the room.
  function connect() {
    if (connection) return;
    sessionId.value = loadOrCreateSessionId(roomId.value);
    connection = createRoomConnection({
      url: wsUrl.value,
      onMessage: handleWebSocketMessage,
      onStatus: (status) => {
        connectionStatus.value = status;
      },
    });
  }

  if (!roomId.value) {
    addNotification("No room ID provided");
    router.push(homeRoute());
  }

  if (!isMissingUsername.value) connect();

  function addNotification(detail: string) {
    if (options.onNotice) return options.onNotice(detail);
    toast.add({ severity: "info", summary: "Notification", detail, life: 3000 });
  }

  function addErrorNotification(summary: string, detail: string) {
    toast.add({ severity: "error", summary, detail, life: 3000 });
  }

  // Keep the URL's `?deck=` truthful so an admin refresh after a
  // mid-session deck change recreates the room on the current deck and
  // copied invite links carry the right hint.
  function syncDeckQuery(deckId: DeckId) {
    if (route.query.deck === deckId) return;
    router.replace({ query: { ...route.query, deck: deckId } });
  }

  // Everything outside the room state that must track its authoritative
  // deck: the recent-rooms hint, the URL query, and the auto-reconnect
  // URL — the last one so an admin reconnect after the room is destroyed
  // recreates it on the current deck, not the connect-time one.
  function followDeck(deckId: DeckId) {
    rememberRoomDeck(roomId.value, deckId);
    syncDeckQuery(deckId);
    const url = new URL(wsUrl.value);
    url.searchParams.set("deck", deckId);
    connection?.updateUrl(url);
  }

  function handleWebSocketMessage(msg: ServerMessage) {
    switch (msg.type) {
      case "joinRoomSuccess":
        input?.cancel();
        reactions.clearRateLimit();
        room.adoptSnapshot(msg.data);
        followDeck(msg.data.deck);
        break;
      case "deckChanged":
        input?.cancel();
        room.deckChanged(msg.data.deck, msg.data.round);
        followDeck(msg.data.deck);
        notifications.newRound(msg.event);
        addNotification(`Deck changed to ${decks[msg.data.deck].label} — votes were reset`);
        break;
      case "reaction":
        reactions.show(msg.data.emoji, msg.data.username, msg.data.target);
        break;
      case "reactionRateLimited":
        reactions.applyRateLimit(msg.data.retryAfterMs);
        break;
      case "userJoined":
        room.memberArrived(msg.data.username, msg.data.role, msg.data.avatar);
        if (msg.data.role === "spectator") {
          addNotification(`${msg.data.username} is watching the room`);
        } else {
          addNotification(`${msg.data.username} joined the room`);
        }
        break;
      case "userLeft":
        room.memberLeft(msg.data.username);
        addNotification(`${msg.data.username} left the room`);
        break;
      case "adminTransferred":
        room.adminChanged(msg.data.newAdmin);
        addNotification(`Admin role transferred to ${msg.data.newAdmin}`);
        break;
      case "userVoted":
        room.memberVoted(msg.data.username, msg.data.vote);
        break;
      case "ownVote":
        room.ownVoteConfirmed(msg.data.vote, msg.data.round);
        break;
      case "voteStatus":
        input?.cancel();
        if (room.adoptVoteSnapshot(msg.data)) notifications.reveal(msg.event);
        break;
      case "votesCleared":
        input?.cancel();
        // Our own clear's echo is acknowledged silently — no cue replay.
        if (room.roundCleared(msg.data.clearedBy, msg.data.round))
          notifications.newRound(msg.event);
        break;
      case "voteLockStatus":
        room.lockChanged(msg.data.locked);
        break;
      case "participantRemoved":
        room.memberLeft(msg.data.participant);
        addNotification(
          `${msg.data.participant} was removed from the room by ${msg.data.removedBy}`,
        );
        break;
      case "youWereRemoved":
        addErrorNotification(
          "Removed from Room",
          `You were removed from the room by ${msg.data.removedBy}`,
        );
        router.push(homeRoute());
        break;
      case "roomClosed":
        addErrorNotification("Room Closed", msg.data.reason);
        router.push(homeRoute());
        break;
      case "notification":
        addNotification(msg.data.details);
        break;
      case "userDisconnected":
        addNotification(`${msg.data.username} lost connection`);
        break;
      case "userReconnected":
        addNotification(`${msg.data.username} reconnected`);
        break;
      case "error":
        addErrorNotification("Error", msg.data.message);
        break;
      default:
        console.error("Unknown message:", msg);
    }
  }

  function join() {
    if (!roomId.value || !usernameModel.value) return;
    store.setUsername(usernameModel.value);
    saveAvatar(avatarModel.value);
    // Keep `?role=` truthful so a refresh rejoins with the same role — set it
    // when spectating, drop it when voting (the dialog can toggle either way).
    const desiredRole = joinAsSpectator.value ? "spectator" : undefined;
    if (route.query.role !== desiredRole) {
      const query = { ...route.query };
      if (desiredRole) query.role = desiredRole;
      else delete query.role;
      router.replace({ query });
    }
    connect();
  }

  // Votes and admin actions are refused up front unless the connection is
  // live: a send while reconnecting goes nowhere, and an optimistic change
  // would linger on screen until the next Snapshot.
  function toggleVoteVisibility() {
    if (!isConnected.value || !room.isAdmin.value) return;
    if (room.votesVisible.value) return connection?.hideVotes();
    // Submit an unfinished single-digit vote before the reveal on the same socket.
    // Playing the same card can also withdraw the only vote.
    input?.flush();
    if (room.hasVotes.value) connection?.revealVotes();
  }

  function toggleVoteLock() {
    input?.cancel();
    if (!isConnected.value) return;
    if (room.votesLocked.value) connection?.unlockVotes();
    else connection?.lockVotes();
  }

  function vote(point: string) {
    input?.cancel();
    if (!isConnected.value) return;
    const previous = room.ownVote.value;
    const cast = room.castOwnVote(point);
    if (cast && previous)
      options.onNotice?.(cast.vote ? "You changed your vote" : "You withdrew your vote");
    if (cast) connection?.submitVote(cast);
  }

  function clearMyVote() {
    input?.cancel();
    if (!isConnected.value) return;
    const cast = room.withdrawOwnVote();
    if (cast) connection?.submitVote(cast);
  }

  function clearAllVotes() {
    input?.cancel();
    if (!isConnected.value) return;
    connection?.clearVotes();
  }

  function startNewRound() {
    clearAllVotes();
  }

  function makeAdmin(name: string) {
    if (!isConnected.value) return;
    if (!room.isAdmin.value || name === room.adminUsername.value) return;
    connection?.transferAdmin(name);
    adminSheetOpen.value = false;
  }

  function handleRemoveParticipant(name: string) {
    if (!isConnected.value) return;
    if (!room.isAdmin.value || name === username.value) return;
    connection?.removeParticipant(name);
  }

  async function copyRoomLink() {
    // Strip our own `?role=spectator` so invitees pick their own role in the
    // welcome dialog; keep `?deck=` since that's an intentional room hint.
    const url = new URL(window.location.href);
    url.searchParams.delete("role");
    try {
      // Rejects when the browser denies it; missing altogether over plain HTTP.
      await navigator.clipboard.writeText(url.toString());
    } catch {
      addErrorNotification("Link not copied", "Copy it from the address bar instead.");
      return;
    }
    copiedRoomLink.value = true;
    setTimeout(() => (copiedRoomLink.value = false), 2000);
  }

  function leaveRoom() {
    router.push(homeRoute());
  }

  function changeDeck(deck: DeckId) {
    if (!isConnected.value) return;
    connection?.changeDeck(deck);
  }

  function teardownRoomSession() {
    input?.dispose();
    reactions.dispose();
    notifications.dispose();
    connection?.disconnect();
    connection = null;
    forgetSessionId(roomId.value);
    store.clearUsername();
  }

  return {
    attachView,
    notificationsEnabled: notifications.notificationsEnabled,
    notificationsUnavailable: notifications.notificationsUnavailable,
    notificationDescription: notifications.notificationDescription,
    toggleNotifications: notifications.toggleNotifications,
    adminSheetOpen,
    avatarModel,
    canReact: reactions.canReact,
    canVote,
    enableVoteInput,
    connectionStatus,
    copiedRoomLink,
    deck: room.deck,
    deckLabel: room.deckLabel,
    hasVotes: room.hasVotes,
    isAdmin: room.isAdmin,
    isConnected,
    isMissingUsername,
    isSpectator: room.isSpectator,
    isVoter: room.isVoter,
    adminUsername: room.adminUsername,
    username,
    joinAsSpectator,
    members: room.members,
    pointEstimate: room.ownVote,
    points: room.points,
    reactionBursts: reactions.reactionBursts,
    reactionFeed: reactions.reactionFeed,
    reactionsRateLimited: reactions.reactionsRateLimited,
    roomId,
    soundCuesEnabled,
    spectatorMembers: room.spectatorMembers,
    totalCount: room.totalCount,
    usernameModel,
    votedCount: room.votedCount,
    votesLocked: room.votesLocked,
    votesVisible: room.votesVisible,
    changeDeck,
    clearAllVotes,
    clearMyVote,
    copyRoomLink,
    handleRemoveParticipant,
    join,
    leaveRoom,
    makeAdmin,
    sendReaction: reactions.sendReaction,
    startNewRound,
    teardownRoomSession,
    toggleSoundCues,
    toggleVoteLock,
    toggleVoteVisibility,
    vote,
  };
}

/** Not authentication — only "this tab again" versus "someone else". */
// Storage can throw when site data is blocked; the id then lives only as
// long as this session, which still covers an in-page auto-reconnect.
function loadOrCreateSessionId(roomId: string): string {
  const key = sessionIdStorageKey(roomId);
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
  } catch {}
  // getRandomValues, not randomUUID: the latter needs a secure context,
  // and the dev stack is reachable over plain http on the LAN.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    sessionStorage.setItem(key, id);
  } catch {}
  return id;
}

function forgetSessionId(roomId: string): void {
  try {
    sessionStorage.removeItem(sessionIdStorageKey(roomId));
  } catch {}
}
