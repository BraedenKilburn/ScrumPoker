import { computed, ref, watch, type Ref } from "vue";
import { normalizeRoomId } from "@shared/types";
import { checkRoom, type RoomCheck } from "@/modules/api";

const DEBOUNCE_MS = 400;

export function generateRoomId() {
  // The LAN dev server can run over HTTP, where randomUUID is unavailable.
  const [id] = crypto.getRandomValues(new Uint32Array(1));
  return id.toString(16).padStart(8, "0");
}

/**
 * Debounced existence check for the room id being typed, so a join form
 * says "Join" vs. "Create" truthfully. Cosmetic only — the form's
 * on-submit check is authoritative. A failed check reads as unknown (null).
 */
export function useRoomProbe(roomId: Ref<string>) {
  const probe = ref<RoomCheck | null>(null);
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let checkToken = 0;

  watch(
    roomId,
    (value) => {
      probe.value = null;
      clearTimeout(debounceTimer);
      const id = normalizeRoomId(value);
      if (!id) return;

      debounceTimer = setTimeout(async () => {
        const token = ++checkToken;
        const result = await checkRoom(id);
        if (token !== checkToken || normalizeRoomId(roomId.value) !== id) return;
        probe.value = result;
      }, DEBOUNCE_MS);
    },
    { immediate: true },
  );

  const resolvedAction = computed(() => {
    if (!probe.value) return null;
    return probe.value.exists ? "join" : "create";
  });

  return { probe, resolvedAction };
}
