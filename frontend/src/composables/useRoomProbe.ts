import { computed, ref, watch, type Ref } from "vue";
import { normalizeRoomId } from "@shared/types";
import { checkRoom, type RoomCheck } from "@/modules/api";

const DEBOUNCE_MS = 400;
const REUSE_MS = 15_000;

export function generateRoomId() {
  // The LAN dev server can run over HTTP, where randomUUID is unavailable.
  const [id] = crypto.getRandomValues(new Uint32Array(1));
  return id.toString(16).padStart(8, "0");
}

/**
 * Debounced existence check for the room id being typed, so a join form
 * says "Join" vs. "Create" truthfully. A failed check reads as unknown (null).
 *
 * On submit, `recentCheck` saves asking again when the answer is fresh. It
 * can still be out of date, so callers must cope with the room having
 * opened or closed since.
 */
export function useRoomProbe(roomId: Ref<string>) {
  const probe = ref<RoomCheck | null>(null);
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let checkToken = 0;
  let checkedId = "";
  let checkedAt = 0;

  watch(
    roomId,
    (value) => {
      probe.value = null;
      clearTimeout(debounceTimer);
      const id = normalizeRoomId(value);
      if (!id) return;

      debounceTimer = setTimeout(async () => {
        const token = ++checkToken;
        const askedAt = Date.now();
        const result = await checkRoom(id);
        if (token !== checkToken || normalizeRoomId(roomId.value) !== id) return;
        probe.value = result;
        checkedId = id;
        checkedAt = askedAt;
      }, DEBOUNCE_MS);
    },
    { immediate: true },
  );

  const resolvedAction = computed(() => {
    if (!probe.value) return null;
    return probe.value.exists ? "join" : "create";
  });

  /** The probe's answer for this room if it is recent enough to act on, else null. */
  function recentCheck(id: string): RoomCheck | null {
    if (normalizeRoomId(id) !== checkedId) return null;
    const age = Date.now() - checkedAt;
    // A negative age means the clock was set back: the real age is unknown.
    return age >= 0 && age <= REUSE_MS ? probe.value : null;
  }

  return { probe, resolvedAction, recentCheck };
}
