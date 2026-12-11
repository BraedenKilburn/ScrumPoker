import {
  defaultDeckId,
  type AvatarEmoji,
  isVoteForDeck,
  type DeckId,
  type ParticipantRole,
  type Vote,
} from "@shared/types";

export type Room = {
  users: Set<string>;
  // Subset of `users`. Spectators never get a `votes` entry, so every
  // vote-derived surface (counts, snapshots, distribution) is voters-only
  // without filtering.
  spectators: Set<string>;
  votes: Map<string, Vote>;
  /** Emoji avatars, keyed by member; a member absent here shows initials. */
  avatars: Map<string, AvatarEmoji>;
  revealed: boolean;
  locked: boolean;
  admin: string;
  deck: DeckId;
  /**
   * Which round of voting the room is in. Starts at 0 and goes up by one
   * each time the votes are reset (clear, or a deck change that changes
   * the deck), so a vote can say which round it was cast in.
   */
  round: number;
};

export interface RoomManager {
  joinRoom(
    roomId: string,
    username: string,
    deck?: DeckId,
    role?: ParticipantRole,
    avatar?: AvatarEmoji,
  ): Room;
  transferAdmin(roomId: string, currentAdmin: string, newAdmin: string): void;
  isAdmin(roomId: string, username: string): boolean;
  getAdmin(roomId: string): string | null;
  /** Drop a member; `destroyed` means the room is gone and members must be told. */
  leaveRoom(roomId: string, username: string): { destroyed: boolean };
  submitVote(roomId: string, username: string, vote: Vote): void;
  setVoteVisibility(roomId: string, username: string, revealed: boolean): void;
  clearVotes(roomId: string, username: string): void;
  getRoomUsers(roomId: string): string[];
  getRoomVisibility(roomId: string): boolean;
  /** One member's vote as the rest of the room may see it — always masked while hidden. */
  getUsersVote(roomId: string, username: string): Vote;
  /**
   * The room's votes as `forUser` is allowed to see them: their own vote
   * is never masked from them (they cast it), everyone else's stays "?"
   * until the round is revealed. Omit `forUser` for a fully masked view.
   * There is no accessor for raw votes — masking cannot be bypassed.
   */
  voteSnapshot(roomId: string, forUser?: string): Map<string, Vote>;
  setVoteLock(roomId: string, username: string, locked: boolean): void;
  getRoomLockState(roomId: string): boolean;
  removeParticipant(roomId: string, adminUsername: string, participantToRemove: string): void;
  isUserInRoom(roomId: string, username: string): boolean;
  roomExists(roomId: string): boolean;
  getRoomDeck(roomId: string): DeckId;
  /** The room's current round; see {@link Room.round}. */
  getRoomRound(roomId: string): number;
  setDeck(roomId: string, username: string, deck: DeckId): boolean;
  getRoomSpectators(roomId: string): string[];
  /** Emoji avatars by member, for snapshots. */
  getRoomAvatars(roomId: string): Record<string, AvatarEmoji>;
  /** One member's emoji avatar, or undefined when they show initials. */
  getAvatar(roomId: string, username: string): AvatarEmoji | undefined;
  isSpectator(roomId: string, username: string): boolean;
  /** How many rooms exist right now. */
  roomCount(): number;
  /** Roster size summed across every room, absent members included. */
  memberCount(): number;
}

export class InMemoryRoomManager implements RoomManager {
  private rooms = new Map<string, Room>();

  // The deck argument is only honored when the room doesn't exist yet
  // (rooms are created implicitly by the first join); joiners inherit
  // the room's deck.
  joinRoom(
    roomId: string,
    username: string,
    deck?: DeckId,
    role?: ParticipantRole,
    avatar?: AvatarEmoji,
  ) {
    if (!this.rooms.has(roomId)) {
      const room: Room = {
        users: new Set(),
        spectators: new Set(),
        votes: new Map(),
        avatars: new Map(),
        revealed: false,
        locked: false,
        admin: username,
        deck: deck ?? defaultDeckId,
        round: 0,
      };
      this.rooms.set(roomId, room);
    }

    const room = this.rooms.get(roomId)!;
    if (room.users.has(username)) throw new Error("Username is already taken");

    room.users.add(username);
    if (role === "spectator") room.spectators.add(username);
    else room.votes.set(username, null);
    if (avatar) room.avatars.set(username, avatar);
    return room;
  }

  transferAdmin(roomId: string, currentAdmin: string, newAdmin: string) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    if (room.admin !== currentAdmin) throw new Error("Only the admin can transfer admin rights");
    if (!room.users.has(newAdmin)) throw new Error("New admin must be in the room");

    room.admin = newAdmin;
  }

  isAdmin(roomId: string, username: string): boolean {
    const room = this.rooms.get(roomId);
    return room ? room.admin === username : false;
  }

  getAdmin(roomId: string): string | null {
    const room = this.rooms.get(roomId);
    return room ? room.admin : null;
  }

  /**
   * Drop a member from the room. The room itself goes when its admin
   * leaves — and only then: every other member can leave without ending
   * the session, and the admin is necessarily the last one standing
   * (`transferAdmin` moves the role, it never vacates it).
   *
   * `destroyed` says exactly that the room is gone, so callers must tell
   * the remaining members. It is not a proxy for "was this the admin".
   */
  leaveRoom(roomId: string, username: string): { destroyed: boolean } {
    const room = this.rooms.get(roomId);
    if (!room) return { destroyed: false };

    room.users.delete(username);
    room.spectators.delete(username);
    room.votes.delete(username);
    room.avatars.delete(username);

    const destroyed = room.admin === username;
    if (destroyed) this.rooms.delete(roomId);

    return { destroyed };
  }

  submitVote(roomId: string, username: string, vote: Vote) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    if (!room.users.has(username)) throw new Error("User not in room");
    if (room.spectators.has(username)) throw new Error("Spectators cannot vote");
    if (room.locked) throw new Error("Votes are locked");
    if (vote != null && !isVoteForDeck(room.deck, vote)) throw new Error("Invalid vote value");
    room.votes.set(username, vote ? vote : null);
  }

  setVoteVisibility(roomId: string, username: string, revealed: boolean) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    if (room.admin !== username) throw new Error("Only the admin can reveal/hide votes");

    room.revealed = revealed;
  }

  clearVotes(roomId: string, username: string) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    if (room.admin !== username) throw new Error("Only the admin can clear votes");

    room.votes.forEach((_, username) => room.votes.set(username, null));
    room.locked = false;
    room.round += 1;
  }

  getRoomUsers(roomId: string) {
    const room = this.rooms.get(roomId);
    return room ? Array.from(room.users) : [];
  }

  getRoomVisibility(roomId: string) {
    const room = this.rooms.get(roomId);
    return room ? room.revealed : false;
  }

  /**
   * The single masking rule. While a round is hidden a cast vote reads as
   * "?" and an uncast one as null — the room learns who is ready, never
   * what they picked. A member's own vote is never masked from them:
   * they cast it, so echoing it back reveals nothing they don't know.
   */
  private maskVote(vote: Vote, revealed: boolean, isOwn: boolean): Vote {
    if (revealed || isOwn) return vote;
    return vote == null ? null : "?";
  }

  getUsersVote(roomId: string, username: string) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    if (!room.users.has(username)) throw new Error("User not in room");

    // Never treated as "own": this feeds the userVoted broadcast, which
    // goes to the rest of the room and excludes the voter themselves.
    return this.maskVote(room.votes.get(username) ?? null, room.revealed, false);
  }

  voteSnapshot(roomId: string, forUser?: string): Map<string, Vote> {
    const room = this.rooms.get(roomId);
    if (!room) return new Map();

    return new Map(
      room.votes
        .entries()
        .map(([username, vote]) => [
          username,
          this.maskVote(vote, room.revealed, username === forUser),
        ]),
    );
  }

  setVoteLock(roomId: string, username: string, locked: boolean) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    if (room.admin !== username) throw new Error("Only the admin can lock/unlock votes");

    room.locked = locked;
  }

  getRoomLockState(roomId: string): boolean {
    const room = this.rooms.get(roomId);
    return room ? room.locked : false;
  }

  removeParticipant(roomId: string, adminUsername: string, participantToRemove: string) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    if (room.admin !== adminUsername) throw new Error("Only the admin can remove participants");
    if (!room.users.has(participantToRemove)) throw new Error("Participant not found in room");
    if (participantToRemove === adminUsername) throw new Error("Admin cannot remove themselves");

    room.users.delete(participantToRemove);
    room.spectators.delete(participantToRemove);
    room.votes.delete(participantToRemove);
    room.avatars.delete(participantToRemove);
  }

  isUserInRoom(roomId: string, username: string): boolean {
    const room = this.rooms.get(roomId);
    return room ? room.users.has(username) : false;
  }

  roomExists(roomId: string): boolean {
    return this.rooms.has(roomId);
  }

  getRoomDeck(roomId: string): DeckId {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    return room.deck;
  }

  getRoomRound(roomId: string): number {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    return room.round;
  }

  getRoomSpectators(roomId: string): string[] {
    const room = this.rooms.get(roomId);
    return room ? Array.from(room.spectators) : [];
  }

  getRoomAvatars(roomId: string): Record<string, AvatarEmoji> {
    const room = this.rooms.get(roomId);
    return room ? Object.fromEntries(room.avatars) : {};
  }

  getAvatar(roomId: string, username: string): AvatarEmoji | undefined {
    return this.rooms.get(roomId)?.avatars.get(username);
  }

  isSpectator(roomId: string, username: string): boolean {
    const room = this.rooms.get(roomId);
    return room ? room.spectators.has(username) : false;
  }

  roomCount(): number {
    return this.rooms.size;
  }

  memberCount(): number {
    let total = 0;
    for (const room of this.rooms.values()) total += room.users.size;
    return total;
  }

  // Returns whether the deck actually changed — a same-deck call is a
  // no-op so an accidental confirm can't wipe votes.
  setDeck(roomId: string, username: string, deck: DeckId): boolean {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("Room does not exist");
    if (room.admin !== username) throw new Error("Only the admin can change the deck");
    if (room.deck === deck) return false;

    room.deck = deck;
    room.votes.forEach((_, username) => room.votes.set(username, null));
    room.revealed = false;
    room.locked = false;
    room.round += 1;
    return true;
  }
}
