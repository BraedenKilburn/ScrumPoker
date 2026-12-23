import { computed, ref, watch } from "vue";
import {
  isAvatarEmoji,
  isDeckId,
  isParticipantRole,
  normalizeRoomId,
  type AvatarEmoji,
  type DeckId,
  type ParticipantRole,
} from "@shared/types";
import { loadAvatar } from "@/modules/avatarPreference";
import { readStored, writeStored } from "@/modules/deviceStorage";

export type RecentRoom = {
  id: string;
  username: string;
  joinedAt: number;
  /** The emoji avatar worn on that visit; absent means initials. */
  avatar?: AvatarEmoji;
  /**
   * The deck last seen in this room — a best-effort hint so one-click
   * rejoin can recreate a dead room on the same scale, never a source
   * of truth for live rooms.
   */
  deck?: DeckId;
  /** The role last used in this room, so one-click rejoin keeps it. */
  role?: ParticipantRole;
};

const RECENT_ROOMS_STORAGE_KEY = "scrum-poker-recent-rooms";
const MAX_RECENT_ROOMS = 3;

function getStoredRooms() {
  try {
    const rooms = JSON.parse(readStored(RECENT_ROOMS_STORAGE_KEY) ?? "[]") as RecentRoom[];
    // Old entries have no avatar/deck/role; tolerate corrupt values by treating them as absent.
    return rooms.map(({ avatar, deck, role, ...room }) => ({
      ...room,
      ...(isAvatarEmoji(avatar) ? { avatar } : {}),
      ...(typeof deck === "string" && isDeckId(deck) ? { deck } : {}),
      ...(typeof role === "string" && isParticipantRole(role) ? { role } : {}),
    }));
  } catch {
    return [];
  }
}

/**
 * Stamp the deck last seen in a room onto its recent-rooms entry.
 * Standalone (straight to localStorage) because the composable's state is
 * per-instance; no-op if the room isn't in the recent list.
 */
export function rememberRoomDeck(roomId: string, deck: DeckId): void {
  const rooms = getStoredRooms();
  const entry = rooms.find((room) => normalizeRoomId(room.id) === normalizeRoomId(roomId));
  if (!entry || entry.deck === deck) return;

  entry.deck = deck;
  writeStored(RECENT_ROOMS_STORAGE_KEY, JSON.stringify(rooms));
}

export function useRecentRooms() {
  const storedRooms = ref<RecentRoom[]>(import.meta.env.SSR ? [] : getStoredRooms());

  watch(
    storedRooms,
    (rooms) => {
      writeStored(RECENT_ROOMS_STORAGE_KEY, JSON.stringify(rooms));
    },
    { deep: true },
  );

  const rooms = computed(() =>
    storedRooms.value
      .filter((room) => room.id && room.username && room.joinedAt)
      .sort((a, b) => b.joinedAt - a.joinedAt)
      .slice(0, MAX_RECENT_ROOMS),
  );

  /** Records a join; the entry wears the device's current avatar. */
  function save(room: Omit<RecentRoom, "avatar">) {
    const avatar = loadAvatar();
    storedRooms.value = [
      { ...room, ...(avatar ? { avatar } : {}) },
      ...storedRooms.value.filter(
        (recentRoom) => normalizeRoomId(recentRoom.id) !== normalizeRoomId(room.id),
      ),
    ].slice(0, MAX_RECENT_ROOMS);
  }

  function clear() {
    storedRooms.value = [];
  }

  return {
    rooms,
    save,
    clear,
  };
}
