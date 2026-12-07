import { computed, readonly, ref, type Ref } from "vue";
import {
  type AvatarEmoji,
  decks,
  defaultDeckId,
  isSpecialToken,
  type DeckId,
  type JoinRoomSuccessMessage,
  type ParticipantRole,
  type SubmitVoteMessage,
  type VoteStatusMessage,
} from "@shared/types";

export type RoomMember = {
  name: string;
  /** Absent when the member shows initials. */
  avatar?: AvatarEmoji;
  point?: string;
  isAdmin: boolean;
  isCurrentUser: boolean;
};

export type SpectatorMember = {
  name: string;
  avatar?: AvatarEmoji;
  isAdmin: boolean;
  isCurrentUser: boolean;
};

export type RoomSnapshot = JoinRoomSuccessMessage["data"];
export type VoteSnapshot = VoteStatusMessage["data"];

/**
 * The client's replica of one room (see GLOSSARY.md "Room state"). The
 * session creates one per room visit and calls one transition per server
 * message; the rules that keep the replica honest — own-vote adoption,
 * echo acknowledgement, own-vote confirmation, the round reset — live here and nowhere else.
 *
 * `me` is a ref because a direct-link visitor only names themselves after
 * the session starts; every "is this me" fact derives from it.
 */
export function createRoomState({ me }: { me: Ref<string> }) {
  // Voters only: spectators have no vote slot, so every vote-derived
  // read below is voters-only by construction.
  const votes = ref<Map<string, string | undefined>>(new Map());
  const spectators = ref<Set<string>>(new Set());
  // Fixed for a seat's lifetime: set on arrival, dropped on departure.
  const avatars = ref<Map<string, AvatarEmoji>>(new Map());
  const admin = ref("");
  const ownVote = ref<string | undefined>(undefined);
  const votesVisible = ref(false);
  const votesLocked = ref(false);
  const deck = ref<DeckId>(defaultDeckId);
  // The room's round as far as we know it; every own vote carries it so
  // the server can drop a vote that was cast before a reset reached us.
  let round = 0;

  // Only server messages move the round: a Snapshot sets it, and reset
  // and vote-status messages advance it. Within one room it only goes up,
  // so a message never winds it back.
  function advanceRound(next: number) {
    round = Math.max(round, next);
  }

  const points = computed(() => decks[deck.value].cards);
  const deckLabel = computed(() => decks[deck.value].label);
  const isAdmin = computed(() => !!me.value && admin.value === me.value);
  const isSpectator = computed(() => spectators.value.has(me.value));
  // Seated once a snapshot lists us among the voters — false before the
  // first snapshot as well as for spectators, so a joiner never holds a
  // hand they might not be entitled to.
  const isVoter = computed(() => !!me.value && votes.value.has(me.value));
  const members = computed<RoomMember[]>(() =>
    Array.from(votes.value.entries())
      .map(([name, point]) => ({
        name,
        avatar: avatars.value.get(name),
        point,
        isAdmin: name === admin.value,
        isCurrentUser: name === me.value,
      }))
      .sort((a, b) => compareMembers(a, b, votesVisible.value, points.value)),
  );
  const votedCount = computed(() => members.value.filter((m) => m.point != null).length);
  const totalCount = computed(() => members.value.length);
  const hasVotes = computed(() => votedCount.value > 0);
  const spectatorMembers = computed<SpectatorMember[]>(() =>
    Array.from(spectators.value)
      .map((name) => ({
        name,
        avatar: avatars.value.get(name),
        isAdmin: name === admin.value,
        isCurrentUser: name === me.value,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  function replaceVotes(next: VoteSnapshot["votes"]) {
    votes.value = new Map(Object.entries(next).map(([name, vote]) => [name, vote ?? undefined]));
    // The server never masks our own vote back to us, so a snapshot is
    // authoritative for it — adopt it rather than reconciling against
    // local state. Covers a round reset we missed while disconnected.
    ownVote.value = votes.value.get(me.value);
  }

  function adoptSnapshot(snapshot: RoomSnapshot) {
    replaceVotes(snapshot.participants);
    spectators.value = new Set(snapshot.spectators);
    // A backend from before avatars sends none: everyone shows initials.
    avatars.value = new Map(Object.entries(snapshot.avatars ?? {}));
    admin.value = snapshot.admin;
    votesLocked.value = snapshot.locked;
    votesVisible.value = snapshot.revealed;
    deck.value = snapshot.deck;
    // Adopted as-is, even if lower: a Snapshot may come from a room
    // re-created under the same id, whose rounds start over.
    round = snapshot.round;
  }

  /** Returns true when this snapshot reveals a round that was hidden. */
  function adoptVoteSnapshot(snapshot: VoteSnapshot) {
    const revealedNow = snapshot.revealed && !votesVisible.value;
    replaceVotes(snapshot.votes);
    votesVisible.value = snapshot.revealed;
    advanceRound(snapshot.round);
    return revealedNow;
  }

  // Our own vote is optimistic: applied here before the server hears of
  // it, which is why memberVoted ignores its (masked) echo. The server's
  // ownVote reply settles it (see ownVoteConfirmed).
  function setOwnVote(vote: string | undefined): SubmitVoteMessage["data"] | null {
    if (votesLocked.value || !isVoter.value) return null;
    ownVote.value = vote;
    votes.value.set(me.value, vote);
    return { vote, round };
  }

  /** Plays a card; the same card again withdraws. Null when refused. */
  function castOwnVote(point: string) {
    return setOwnVote(point === ownVote.value ? undefined : point);
  }

  function withdrawOwnVote() {
    return setOwnVote(undefined);
  }

  /**
   * The server's answer to one of our votes: what it recorded for us,
   * whether it accepted, refused (locked) or dropped (stale round) the
   * vote. Adopted only for the round we are in — a reply from an earlier
   * round describes a hand that has since been reset.
   */
  function ownVoteConfirmed(vote: string | null, voteRound: number) {
    if (voteRound !== round || !isVoter.value) return;
    ownVote.value = vote ?? undefined;
    votes.value.set(me.value, ownVote.value);
  }

  function memberVoted(name: string, vote: string | null) {
    if (name === me.value) return;
    votes.value.set(name, vote ?? undefined);
  }

  // Mirrors the backend's clear and deck change: every vote gone, the
  // round hidden and unlocked.
  function resetRound() {
    ownVote.value = undefined;
    votes.value.forEach((_, name) => votes.value.set(name, undefined));
    votesVisible.value = false;
    votesLocked.value = false;
  }

  /**
   * The room moved to a new round: every hand reset, ours included, even
   * when we cleared it. The admin's own clear is not applied before this
   * echo: a refused clear then changes nothing, and an ownVote reply to a
   * vote cast just before the clear can't re-select a card after the
   * reset, since this echo follows that reply on the same socket.
   *
   * Returns true when someone else reset the round (the new-round cue);
   * our own clear's echo is acknowledged silently.
   */
  function roundCleared(by: string, newRound: number) {
    advanceRound(newRound);
    resetRound();
    return by !== me.value;
  }

  function deckChanged(next: DeckId, newRound: number) {
    deck.value = next;
    resetRound();
    advanceRound(newRound);
  }

  function memberArrived(name: string, role: ParticipantRole, avatar?: AvatarEmoji) {
    if (role === "spectator") spectators.value.add(name);
    else votes.value.set(name, undefined);
    if (avatar) avatars.value.set(name, avatar);
    else avatars.value.delete(name);
  }

  function memberLeft(name: string) {
    votes.value.delete(name);
    spectators.value.delete(name);
    avatars.value.delete(name);
  }

  function adminChanged(name: string) {
    admin.value = name;
  }

  function lockChanged(locked: boolean) {
    votesLocked.value = locked;
  }

  return {
    members,
    spectatorMembers,
    votedCount,
    totalCount,
    hasVotes,
    adminUsername: readonly(admin),
    ownVote: readonly(ownVote),
    votesVisible: readonly(votesVisible),
    votesLocked: readonly(votesLocked),
    deck: readonly(deck),
    points,
    deckLabel,
    isAdmin,
    isSpectator,
    isVoter,
    adoptSnapshot,
    adoptVoteSnapshot,
    castOwnVote,
    withdrawOwnVote,
    ownVoteConfirmed,
    memberVoted,
    roundCleared,
    deckChanged,
    memberArrived,
    memberLeft,
    adminChanged,
    lockChanged,
  };
}

export type RoomState = ReturnType<typeof createRoomState>;

function compareMembers(
  a: RoomMember,
  b: RoomMember,
  votesVisible: boolean,
  cards: readonly string[],
): number {
  if (votesVisible) {
    if (a.point == null && b.point != null) return 1;
    if (b.point == null && a.point != null) return -1;
    if (a.point != null && b.point != null) {
      const aSpecial = isSpecialToken(a.point);
      const bSpecial = isSpecialToken(b.point);
      if (aSpecial && !bSpecial) return 1;
      if (bSpecial && !aSpecial) return -1;
      // Sort revealed votes by rank within the deck so non-numeric
      // scales (T-shirt) order correctly; unknown values sink last.
      const rankA = pointRank(a.point, cards);
      const rankB = pointRank(b.point, cards);
      if (rankA !== rankB) return rankA - rankB;
    }
  }
  return a.name.localeCompare(b.name);
}

function pointRank(point: string, cards: readonly string[]): number {
  const rank = cards.indexOf(point);
  return rank === -1 ? Infinity : rank;
}
