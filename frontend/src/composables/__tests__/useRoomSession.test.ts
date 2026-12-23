import { createRoomLifetime } from "../roomLifetime";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { CloseReason } from "@shared/types";
import { useVoteInput } from "../useVoteInput";
import { FakeSocket } from "@/testing/fakeSocket";

const { route, router, toast } = vi.hoisted(() => ({
  route: { query: {} as Record<string, string> },
  router: {
    push: vi.fn(),
    replace: vi.fn(),
  },
  toast: { add: vi.fn() },
}));

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => router,
}));

vi.mock("primevue/usetoast", () => ({
  useToast: () => toast,
}));

class MemoryStorage implements Storage {
  private values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

const audioStarts: number[] = [];

class FakeAudioContext {
  currentTime = 0;
  destination = {};
  state = "running";
}

class FakeOscillatorNode {
  constructor(_context: FakeAudioContext, _options: { type: string; frequency: number }) {}

  connect(node: unknown) {
    return node as FakeGainNode;
  }

  start(time: number) {
    audioStarts.push(time);
  }

  stop() {}
}

class FakeGainNode {
  gain = {
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };

  constructor(_context: FakeAudioContext, _options: { gain: number }) {}

  connect() {
    return this;
  }
}

let useRootStore: typeof import("@/stores/root").useRootStore;
let useRoomSession: typeof import("../useRoomSession").useRoomSession;

beforeAll(async () => {
  vi.stubGlobal("localStorage", new MemoryStorage());
  vi.stubGlobal("sessionStorage", new MemoryStorage());
  localStorage.setItem("sound-cues-enabled", "true");
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("OscillatorNode", FakeOscillatorNode);
  vi.stubGlobal("GainNode", FakeGainNode);
  vi.stubEnv("VITE_SOCKET_URL", "ws://localhost:3000");
  vi.spyOn(performance, "now").mockReturnValue(1_000);

  ({ useRootStore } = await import("@/stores/root"));
  ({ useRoomSession } = await import("../useRoomSession"));
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("sound-cues-enabled", "true");
  FakeSocket.instances = [];
  audioStarts.length = 0;
  route.query = {};
  router.push.mockClear();
  router.replace.mockClear();
  toast.add.mockClear();
  setActivePinia(createPinia());
});

function joinedRoom(
  username: string,
  participants: Record<string, string | null>,
  { round = 0 }: { round?: number } = {},
) {
  useRootStore().setUsername(username);
  const session = useRoomSession("room1");
  const socket = FakeSocket.instances.at(-1)!;
  socket.emitOpen();
  socket.emitMessage({
    type: "joinRoomSuccess",
    data: {
      participants,
      spectators: [],
      admin: "admin",
      locked: false,
      revealed: false,
      deck: "fibonacci",
      round,
    },
  });
  return { session, socket };
}

const sentOfType = (socket: FakeSocket, type: string) =>
  socket.sent.map((raw) => JSON.parse(raw)).filter((msg) => msg.type === type);

describe("useRoomSession sender echoes", () => {
  it("sends the actor's vote and keeps it when its masked broadcast echoes back", () => {
    const { session, socket } = joinedRoom("voter", { voter: null });

    session.vote("5");
    socket.emitMessage({ type: "userVoted", data: { username: "voter", vote: "?" } });

    expect(sentOfType(socket, "submitVote")).toEqual([
      { type: "submitVote", data: { vote: "5", round: 0 } },
    ]);
    expect(session.pointEstimate.value).toBe("5");
  });

  it("sends each vote with the round the room is in", () => {
    const { session, socket } = joinedRoom("voter", { voter: null }, { round: 3 });

    session.vote("5");
    // A hidden vote status keeps this test free of sound cues, whose
    // throttle is shared across the file.
    socket.emitMessage({
      type: "voteStatus",
      data: { revealed: false, votes: { voter: "5" }, round: 4 },
    });
    session.vote("8");
    session.clearMyVote();

    expect(sentOfType(socket, "submitVote")).toEqual([
      { type: "submitVote", data: { vote: "5", round: 3 } },
      { type: "submitVote", data: { vote: "8", round: 4 } },
      { type: "submitVote", data: { round: 4 } },
    ]);
  });

  it("settles the own vote on the server's ownVote reply", () => {
    const { session, socket } = joinedRoom("voter", { voter: null });

    session.vote("5");
    socket.emitMessage({ type: "error", data: { message: "Votes are locked" } });
    socket.emitMessage({ type: "ownVote", data: { vote: null, round: 0 } });

    expect(session.pointEstimate.value).toBeUndefined();
  });

  it("an admin who votes then starts a new round before the vote's reply ends with no vote", () => {
    const { session, socket } = joinedRoom("admin", { admin: null, bob: null });

    session.vote("5");
    session.startNewRound();
    // The server recorded "5" in round 0, then cleared into round 1.
    socket.emitMessage({ type: "ownVote", data: { vote: "5", round: 0 } });
    socket.emitMessage({ type: "votesCleared", data: { clearedBy: "admin", round: 1 } });

    expect(session.pointEstimate.value).toBeUndefined();
    expect(session.members.value.find((m) => m.isCurrentUser)?.point).toBeUndefined();
  });

  it("a refused new round leaves the admin's recorded vote on screen", () => {
    const { session, socket } = joinedRoom("admin", { admin: null, bob: null });
    session.vote("5");
    socket.emitMessage({ type: "ownVote", data: { vote: "5", round: 0 } });

    session.startNewRound();
    socket.emitMessage({
      type: "error",
      data: { message: "Only the admin can clear votes" },
    });

    expect(sentOfType(socket, "clearVotes")).toHaveLength(1);
    expect(session.pointEstimate.value).toBe("5");
  });

  it("acknowledges its own clear silently and cues a clear by another admin", () => {
    const { session, socket } = joinedRoom("admin", { admin: null });

    session.vote("5");
    session.startNewRound();
    socket.emitMessage({ type: "votesCleared", data: { clearedBy: "admin", round: 1 } });

    expect(sentOfType(socket, "clearVotes")).toHaveLength(1);
    expect(session.pointEstimate.value).toBeUndefined();
    expect(audioStarts).toEqual([]);

    session.vote("8");
    socket.emitMessage({ type: "votesCleared", data: { clearedBy: "next-admin", round: 2 } });

    expect(session.pointEstimate.value).toBeUndefined();
    expect(audioStarts).toHaveLength(1);
  });
});

describe("useRoomSession joining", () => {
  it("opens one connection when join is called twice", () => {
    const session = useRoomSession("room1");
    expect(FakeSocket.instances).toHaveLength(0);

    session.usernameModel.value = "voter";
    session.join();
    session.join();

    expect(FakeSocket.instances).toHaveLength(1);
  });
});

describe("useRoomSession avatar", () => {
  const avatarOf = (socket: FakeSocket) => socket.url.searchParams.get("avatar");

  it("sends the device's emoji avatar on the connect URL", () => {
    localStorage.setItem("avatar-emoji", "🦊");
    const session = useRoomSession("room1");
    session.usernameModel.value = "voter";
    session.join();

    expect(avatarOf(FakeSocket.instances[0]!)).toBe("🦊");
  });

  it("sends and remembers an avatar picked in the welcome dialog", () => {
    const session = useRoomSession("room1");
    session.usernameModel.value = "voter";
    session.avatarModel.value = "🐙";
    session.join();

    expect(avatarOf(FakeSocket.instances[0]!)).toBe("🐙");
    expect(localStorage.getItem("avatar-emoji")).toBe("🐙");
  });

  it("sends none for initials, or for a value the allowlist no longer has", () => {
    localStorage.setItem("avatar-emoji", "not-an-emoji");
    const session = useRoomSession("room1");
    session.usernameModel.value = "voter";
    session.join();

    expect(avatarOf(FakeSocket.instances[0]!)).toBeNull();
  });
});

describe("useRoomSession session id", () => {
  const sessionOf = (socket: FakeSocket) => socket.url.searchParams.get("session");

  it("is created on join and sent on the connect URL", () => {
    const session = useRoomSession("room1");
    session.usernameModel.value = "voter";
    session.join();

    expect(sessionOf(FakeSocket.instances[0]!)).toMatch(/\S{16,}/);
  });

  it("is replayed by auto-reconnect, including after a deck change", () => {
    vi.useFakeTimers();
    try {
      const { session, socket } = joinedRoom("admin", { admin: null });
      const id = sessionOf(socket);

      socket.emitClose(1006);
      vi.advanceTimersByTime(1000);
      expect(sessionOf(FakeSocket.instances.at(-1)!)).toBe(id);

      FakeSocket.instances.at(-1)!.emitOpen();
      session.changeDeck("tshirt");
      FakeSocket.instances.at(-1)!.emitMessage({
        type: "deckChanged",
        data: { deck: "tshirt" },
      });
      FakeSocket.instances.at(-1)!.emitClose(1006);
      vi.advanceTimersByTime(1000);
      expect(sessionOf(FakeSocket.instances.at(-1)!)).toBe(id);
    } finally {
      vi.useRealTimers();
    }
  });

  it("survives a reload of the tab", () => {
    const first = joinedRoom("voter", { voter: null });

    // A reload builds a fresh session; sessionStorage is all that carries over.
    setActivePinia(createPinia());
    const reloaded = joinedRoom("voter", { voter: null });

    expect(sessionOf(reloaded.socket)).toBe(sessionOf(first.socket));
  });

  it("is removed on teardown, so rejoining uses a fresh one", () => {
    const first = joinedRoom("voter", { voter: null });
    first.session.teardownRoomSession();

    const rejoined = joinedRoom("voter", { voter: null });

    expect(sessionOf(rejoined.socket)).not.toBe(sessionOf(first.socket));
  });

  it("is kept per room", () => {
    useRootStore().setUsername("voter");
    useRoomSession("room1");
    useRoomSession("room2");
    const [one, two] = FakeSocket.instances;

    expect(sessionOf(one!)).not.toBe(sessionOf(two!));
  });
});

describe("useRoomSession while reconnecting", () => {
  const allFrames = () => FakeSocket.instances.flatMap((s) => s.sent);

  it("refuses votes and withdrawals and leaves the own vote unchanged", () => {
    const { session, socket } = joinedRoom("voter", { admin: null, voter: null });
    session.vote("5");
    const framesBefore = allFrames().length;

    socket.emitClose(1006);
    expect(session.connectionStatus.value).toBe("reconnecting");

    session.vote("8");
    expect(session.pointEstimate.value).toBe("5");
    session.clearMyVote();
    expect(session.pointEstimate.value).toBe("5");
    expect(allFrames()).toHaveLength(framesBefore);
  });

  it("refuses admin actions and leaves Room state unchanged", () => {
    const { session, socket } = joinedRoom("admin", { admin: null, voter: "?" });
    session.vote("5");
    const framesBefore = allFrames().length;

    socket.emitClose(1006);
    session.adminSheetOpen.value = true;

    session.clearAllVotes();
    session.startNewRound();
    session.toggleVoteVisibility();
    session.toggleVoteLock();
    session.changeDeck("tshirt");
    session.makeAdmin("voter");
    session.handleRemoveParticipant("voter");

    expect(session.pointEstimate.value).toBe("5");
    expect(session.hasVotes.value).toBe(true);
    expect(session.votesVisible.value).toBe(false);
    expect(session.votesLocked.value).toBe(false);
    expect(session.deck.value).toBe("fibonacci");
    expect(session.isAdmin.value).toBe(true);
    expect(session.members.value.map((m) => m.name)).toContain("voter");
    expect(session.adminSheetOpen.value).toBe(true);
    expect(allFrames()).toHaveLength(framesBefore);
  });
});

describe("useRoomSession superseded", () => {
  it("stops acting as connected, explains why and goes Home when another tab takes the seat", () => {
    const { session, socket } = joinedRoom("alice", { alice: null, admin: null });

    socket.emitClose(1000, CloseReason.Superseded);
    session.vote("5");

    expect(session.isConnected.value).toBe(false);
    expect(sentOfType(socket, "submitVote")).toEqual([]);
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({ detail: "This room was opened in another tab" }),
    );
    expect(router.push).toHaveBeenCalledWith({ name: "Home" });
  });
});

describe("useRoomSession teardown", () => {
  it("forgets the confirmed name for this visit but keeps it prefilled", () => {
    const { session } = joinedRoom("voter", { voter: null });

    session.teardownRoomSession();

    expect(useRootStore().username).toBe("");
    expect(localStorage.getItem("username")).toBe("voter");
  });
});

describe("room session desktop notifications", () => {
  it("keeps snapshots silent and routes clear, deck change, and re-reveal events for spectators", async () => {
    const { notificationBrowserFamily, settleNotifications } =
      await import("@/testing/fakeNotificationBrowser");
    const family = notificationBrowserFamily();
    family.values.set("desktop-notifications-enabled", "true");
    const tab = family.tab();
    const store = useRootStore();
    store.setUsername("watcher");
    const session = useRoomSession("room1", { notificationBrowser: tab.browser });
    const socket = FakeSocket.instances.at(-1)!;
    socket.emitOpen();
    const snapshot = {
      type: "joinRoomSuccess",
      data: {
        participants: { admin: null },
        spectators: ["watcher"],
        admin: "admin",
        locked: false,
        revealed: true,
        deck: "fibonacci",
        round: 0,
      },
    };
    socket.emitMessage(snapshot);
    await settleNotifications();
    expect(tab.shown).toEqual([]);
    const event = { stream: "server", sequence: 1, actor: "admin" };
    socket.emitMessage({ type: "votesCleared", data: { clearedBy: "admin", round: 1 }, event });
    await settleNotifications();
    expect(tab.shown.at(-1)?.title).toBe("room1 — New round started");
    socket.emitMessage({
      type: "voteStatus",
      data: { revealed: true, votes: { admin: "5" }, round: 1 },
      event: { ...event, sequence: 2 },
    });
    await settleNotifications();
    expect(tab.shown.at(-1)?.title).toBe("room1 — Votes revealed");
    socket.emitMessage({
      type: "voteStatus",
      data: { revealed: false, votes: { admin: "?" }, round: 1 },
      event: { ...event, sequence: 3 },
    });
    socket.emitMessage({
      type: "voteStatus",
      data: { revealed: true, votes: { admin: "5" }, round: 1 },
      event: { ...event, sequence: 4 },
    });
    await settleNotifications();
    expect(tab.shown).toHaveLength(3);
    socket.emitMessage({
      type: "deckChanged",
      data: { deck: "tshirt", round: 2 },
      event: { ...event, sequence: 5 },
    });
    await settleNotifications();
    expect(tab.shown.at(-1)?.title).toBe("room1 — New round started");
    expect(audioStarts).toEqual([]);
    socket.emitMessage(snapshot);
    await settleNotifications();
    expect(tab.shown).toHaveLength(4);
    session.teardownRoomSession();
    expect(tab.shown.every((n) => n.closed)).toBe(true);
  });
});

it("suppresses the admin's own native alerts and uses original foreground sound only when enabled", async () => {
  const { notificationBrowserFamily, settleNotifications } =
    await import("@/testing/fakeNotificationBrowser");
  const family = notificationBrowserFamily();
  family.values.set("desktop-notifications-enabled", "true");
  const tab = family.tab();
  const store = useRootStore();
  store.setUsername("admin");
  const session = useRoomSession("room1", { notificationBrowser: tab.browser });
  const socket = FakeSocket.instances.at(-1)!;
  socket.emitOpen();
  socket.emitMessage({
    type: "deckChanged",
    data: { deck: "tshirt", round: 2 },
    event: { stream: "server", sequence: 1, actor: "admin" },
  });
  socket.emitMessage({
    type: "voteStatus",
    data: { revealed: true, votes: {}, round: 1 },
    event: { stream: "server", sequence: 2, actor: "admin" },
  });
  await settleNotifications();
  expect(tab.shown).toEqual([]);
  expect(audioStarts).toEqual([]);
  tab.setActive(true);
  vi.spyOn(performance, "now").mockReturnValue(10_000);
  socket.emitMessage({
    type: "votesCleared",
    data: { clearedBy: "other", round: 1 },
    event: { stream: "server", sequence: 3, actor: "other" },
  });
  await settleNotifications();
  expect(audioStarts).toHaveLength(1);
  session.toggleSoundCues();
  vi.spyOn(performance, "now").mockReturnValue(20_000);
  socket.emitMessage({
    type: "voteStatus",
    data: { revealed: true, votes: {}, round: 1 },
    event: { stream: "server", sequence: 4, actor: "other" },
  });
  await settleNotifications();
  expect(audioStarts).toHaveLength(1);
  expect(tab.shown).toEqual([]);
  session.teardownRoomSession();
});

it("respects Sound being disabled in another tab before a foreground cue", async () => {
  const { notificationBrowserFamily, settleNotifications } =
    await import("@/testing/fakeNotificationBrowser");
  const family = notificationBrowserFamily();
  family.values.set("desktop-notifications-enabled", "true");
  const tab = family.tab();
  tab.setActive(true);
  useRootStore().setUsername("voter");
  const session = useRoomSession("room1", { notificationBrowser: tab.browser });
  if (!session.soundCuesEnabled.value) session.toggleSoundCues();
  audioStarts.length = 0;
  localStorage.setItem("sound-cues-enabled", "false");
  vi.spyOn(performance, "now").mockReturnValue(30_000);
  const socket = FakeSocket.instances.at(-1)!;
  socket.emitOpen();
  socket.emitMessage({
    type: "votesCleared",
    data: { clearedBy: "admin", round: 1 },
    event: { stream: "server", sequence: 1, actor: "admin" },
  });
  await settleNotifications();
  expect(audioStarts).toEqual([]);
  session.teardownRoomSession();
});

describe("copying the room link", () => {
  function copyWith(clipboard: { writeText: () => Promise<void> } | undefined) {
    const { session } = joinedRoom("alice", { alice: null });
    // After joining: the session takes a window to mean a whole browser.
    vi.stubGlobal("window", { location: { href: "https://poker.test/room/room1?role=spectator" } });
    vi.stubGlobal("navigator", { clipboard });
    return session;
  }
  // Only these two: unstubAllGlobals would drop the storage and socket fakes.
  const realNavigator = globalThis.navigator;
  afterEach(() => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("navigator", realNavigator);
  });

  it("says Copied once the browser has copied it", async () => {
    const writeText = vi.fn(async () => {});
    const session = copyWith({ writeText });

    await session.copyRoomLink();

    expect(writeText).toHaveBeenCalledWith("https://poker.test/room/room1");
    expect(session.copiedRoomLink.value).toBe(true);
  });

  it.each([
    ["denied", { writeText: () => Promise.reject(new Error("denied")) }],
    ["unavailable", undefined],
  ])("says so when the clipboard is %s", async (_, clipboard) => {
    const session = copyWith(clipboard);

    await session.copyRoomLink();

    expect(session.copiedRoomLink.value).toBe(false);
    expect(toast.add).toHaveBeenCalledWith(expect.objectContaining({ summary: "Link not copied" }));
  });
});

it("joins and keeps the sound choice when the browser blocks storage", () => {
  const working = globalThis.localStorage;
  const blocked = () => {
    throw new DOMException("Blocked", "SecurityError");
  };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
  try {
    const { session } = joinedRoom("alice", { alice: null });
    expect(session.isConnected.value).toBe(true);

    const before = session.soundCuesEnabled.value;
    session.toggleSoundCues();
    expect(session.soundCuesEnabled.value).toBe(!before);
    session.teardownRoomSession();
  } finally {
    vi.stubGlobal("localStorage", working);
  }
});

describe("useRoomSession hosted by another frontend", () => {
  function hosted() {
    const notices: string[] = [];
    useRootStore().setUsername("alice");
    const session = useRoomSession("room1", {
      homeRoute: "Table3DLobby",
      onNotice: (detail) => notices.push(detail),
    });
    const socket = FakeSocket.instances.at(-1)!;
    socket.emitOpen();
    return { session, socket, notices };
  }

  it("hands room notices to the host instead of toasting them", () => {
    const { socket, notices } = hosted();

    socket.emitMessage({ type: "userJoined", data: { username: "bob", role: "voter" } });

    expect(notices).toEqual(["bob joined the room"]);
    expect(toast.add).not.toHaveBeenCalled();
  });

  it("still toasts errors, and goes to the host's home when the room closes", () => {
    const { socket, notices } = hosted();

    socket.emitMessage({ type: "roomClosed", data: { reason: "The admin left" } });

    expect(notices).toEqual([]);
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({ severity: "error", detail: "The admin left" }),
    );
    expect(router.push).toHaveBeenCalledWith({ name: "Table3DLobby" });
  });

  it("sends a reaction's target and keeps it on the ones that arrive", () => {
    const { session, socket } = hosted();

    session.sendReaction("🎉", "bob");
    expect(sentOfType(socket, "sendReaction")).toEqual([
      { type: "sendReaction", data: { emoji: "🎉", target: "bob" } },
    ]);

    socket.emitMessage({
      type: "reaction",
      data: { username: "bob", emoji: "🤔", target: "alice" },
    });
    expect(session.reactionBursts.value).toEqual([
      expect.objectContaining({ from: "bob", emoji: "🤔", target: "alice" }),
    ]);
    session.teardownRoomSession();
  });
});

describe("table vote input", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    return () => vi.useRealTimers();
  });

  it("submits a pending vote before revealing, without a later duplicate", () => {
    const { session, socket } = joinedRoom("admin", { admin: null, voter: "?" });
    const input = session.enableVoteInput(useVoteInput);
    input.typeKey("1");
    session.toggleVoteVisibility();
    expect(socket.sent.map((raw) => JSON.parse(raw))).toEqual([
      { type: "submitVote", data: { vote: "1", round: 0 } },
      { type: "revealVotes" },
    ]);
    vi.advanceTimersByTime(800);
    expect(socket.sent).toHaveLength(2);
  });

  it("checks for votes after resolving a pending withdrawal", () => {
    const { session, socket } = joinedRoom("admin", { admin: "1" });
    const input = session.enableVoteInput(useVoteInput);
    input.typeKey("1");
    session.toggleVoteVisibility();
    expect(session.hasVotes.value).toBe(false);
    expect(sentOfType(socket, "revealVotes")).toEqual([]);
  });

  it("lets a click supersede an unfinished number", () => {
    const { session, socket } = joinedRoom("voter", { voter: null });
    const input = session.enableVoteInput(useVoteInput);
    input.typeKey("1");
    session.vote("8");
    vi.advanceTimersByTime(800);
    expect(sentOfType(socket, "submitVote").map(({ data }) => data.vote)).toEqual(["8"]);
  });

  it("commits a single digit after a pause and a complete number immediately", () => {
    const { session, socket } = joinedRoom("voter", { voter: null });
    const input = session.enableVoteInput(useVoteInput);
    input.typeKey("1");
    expect(socket.sent).toHaveLength(0);
    vi.advanceTimersByTime(800);
    input.typeKey("1");
    input.typeKey("3");
    expect(sentOfType(socket, "submitVote").map(({ data }) => data.vote)).toEqual(["1", "13"]);
  });

  it("drops pending digits across resets, deck changes and teardown", () => {
    const { session, socket } = joinedRoom("voter", { voter: null });
    const input = session.enableVoteInput(useVoteInput);
    input.typeKey("1");
    socket.emitMessage({ type: "votesCleared", data: { clearedBy: "admin", round: 1 } });
    vi.advanceTimersByTime(800);
    input.typeKey("1");
    socket.emitMessage({ type: "deckChanged", data: { deck: "linear", round: 2 } });
    vi.advanceTimersByTime(800);
    input.typeKey("1");
    session.teardownRoomSession();
    expect(input.pending.value).toBe("");
    vi.advanceTimersByTime(800);
    expect(sentOfType(socket, "submitVote")).toEqual([]);
  });

  it("lets a new admin unlock without submitting a pre-lock digit", () => {
    const { session, socket } = joinedRoom("voter", { voter: null, admin: "?" });
    const input = session.enableVoteInput(useVoteInput);
    input.typeKey("1");
    socket.emitMessage({ type: "voteLockStatus", data: { locked: true } });
    socket.emitMessage({ type: "adminTransferred", data: { newAdmin: "voter" } });
    expect(session.isAdmin.value).toBe(true);
    expect(session.canVote.value).toBe(false);
    session.toggleVoteLock();
    expect(sentOfType(socket, "unlockVotes")).toHaveLength(1);
    socket.emitMessage({ type: "voteLockStatus", data: { locked: false } });
    vi.advanceTimersByTime(800);
    expect(sentOfType(socket, "submitVote")).toEqual([]);
    expect(session.canVote.value).toBe(true);
  });

  it("allows changes and withdrawals after reveal until locked", () => {
    const { session, socket } = joinedRoom("voter", { voter: "5" });
    socket.emitMessage({
      type: "voteStatus",
      data: { votes: { voter: "5" }, revealed: true, round: 0 },
    });
    expect(session.canVote.value).toBe(true);
    session.vote("8");
    session.vote("8");
    socket.emitMessage({ type: "voteLockStatus", data: { locked: true } });
    session.vote("3");
    expect(sentOfType(socket, "submitVote").map(({ data }) => data.vote)).toEqual(["8", undefined]);
  });
});

describe("participant management", () => {
  it.each(["voter", "spectator"])(
    "can remove or promote a %s until admin rights transfer",
    (role) => {
      const { session, socket } = joinedRoom("admin", { admin: null });
      for (const username of ["Bob", "Chris"]) {
        socket.emitMessage({ type: "userJoined", data: { username, role } });
      }
      session.handleRemoveParticipant("admin");
      session.makeAdmin("admin");
      session.handleRemoveParticipant("Bob");
      socket.emitMessage({
        type: "participantRemoved",
        data: { participant: "Bob", removedBy: "admin" },
      });
      session.makeAdmin("Chris");
      socket.emitMessage({ type: "adminTransferred", data: { newAdmin: "Chris" } });
      expect(session.isAdmin.value).toBe(false);
      session.handleRemoveParticipant("Chris");
      session.makeAdmin("admin");
      expect(socket.sent.map((frame) => JSON.parse(frame))).toEqual([
        { type: "removeParticipant", data: { participant: "Bob" } },
        { type: "transferAdmin", data: { newAdmin: "Chris" } },
      ]);
    },
  );
});

it("shares a live vote, role and socket across renderers until leaving the room", () => {
  const owner = createRoomLifetime();
  const session = owner.open("room1", () => joinedRoom("admin", { admin: null }).session);
  const socket = FakeSocket.instances[0];
  session.vote("5");
  owner.leaveUnless("ROOM1");
  const next = owner.open("room1", () => useRoomSession("room1"));
  expect(FakeSocket.instances).toHaveLength(1);
  expect(socket.closedWith).toBeNull();
  expect(next.pointEstimate.value).toBe("5");
  expect(next.isAdmin.value).toBe(true);
  const notice = vi.fn();
  const detach = next.attachView({ onNotice: notice });
  socket.emitMessage({ type: "userJoined", data: { username: "Bo", role: "voter" } });
  expect(notice).toHaveBeenCalledWith("Bo joined the room");
  detach();
  owner.leaveUnless("another");
  expect(socket.closedWith).not.toBeNull();
  expect(useRootStore().username).toBeFalsy();
});
