<script setup lang="ts">
import { computed, shallowRef } from "vue";
import type { ReactionEmoji } from "@shared/types";
import type { RoomMember } from "@/modules/roomState";
import { deckTone, toneColor } from "@/modules/deckTone";
import { reactionLabels } from "@/modules/reactionLabels";
import type { Plate } from "@/modules/table3d/layout";

/**
 * The names under the avatars at the 3D table. They move with the camera, so
 * this owns where they are: placing them must not re-render the room.
 */
const props = defineProps<{
  members: readonly RoomMember[];
  cards: readonly string[];
  /** The cards have turned over, so votes may be shown. */
  revealed: boolean;
  spotlit: readonly string[];
  /** One card is being looked at: everyone who isn't spotlit dims. */
  focused: boolean;
  reaction: ReactionEmoji;
  disabled: boolean;
}>();
defineEmits<{ pick: [name: string] }>();

const plates = shallowRef<Plate[]>([]);
function place(next: Plate[]) {
  if (
    next.length === plates.value.length &&
    next.every((p, i) => {
      const old = plates.value[i];
      return old.name === p.name && old.x === p.x && old.y === p.y && old.width === p.width;
    })
  )
    return;
  plates.value = next;
}
defineExpose({ place });

const others = computed(
  () => new Map(props.members.filter((m) => !m.isCurrentUser).map((m) => [m.name, m])),
);
const labels = computed(() =>
  plates.value.flatMap((plate) => {
    const member = others.value.get(plate.name);
    if (!member) return [];
    const value = props.revealed ? member.point : undefined;
    const status = member.point == null ? "waiting" : value ? "voted " + value : "voted";
    const spotlit = props.spotlit.includes(plate.name);
    return [
      {
        ...plate,
        admin: member.isAdmin,
        status,
        badge: value ?? (member.point != null ? "✓" : ""),
        spotlit,
        dim: props.focused && props.revealed && !spotlit,
        color: value ? toneColor(deckTone(value, props.cards)) : undefined,
      },
    ];
  }),
);
</script>

<template>
  <div class="seat-labels" aria-label="Teammates" role="group">
    <button
      v-for="plate in labels"
      :key="plate.name"
      type="button"
      class="nameplate"
      :class="{ spotlit: plate.spotlit, dim: plate.dim }"
      :style="{
        transform: 'translate(' + plate.x + 'px,' + plate.y + 'px)',
        width: plate.width + 'px',
      }"
      :title="plate.name"
      :disabled="disabled"
      :aria-label="`${plate.name}${plate.admin ? ', admin' : ''}, ${plate.status}. Send ${reactionLabels[reaction]}`"
      @click="$emit('pick', plate.name)"
    >
      <span v-if="plate.admin" aria-hidden="true">♛</span>
      <span class="seat-name">{{ plate.name }}</span>
      <b v-if="plate.badge" :style="{ background: plate.color }">{{ plate.badge }}</b>
    </button>
  </div>
</template>

<style scoped>
.nameplate {
  position: absolute;
  left: 0;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 5px;
  border-radius: 16px;
  background: #12161df2;
  color: #fafafa;
  font:
    700 13px/1 "Open Sans Variable",
    sans-serif;
  box-shadow: 0 2px 5px #0006;
  border: 1px solid #ffffff36;
  pointer-events: auto;
  cursor: pointer;
}
.nameplate:disabled {
  cursor: default;
}
.nameplate:hover:not(:disabled) {
  border-color: var(--p-emerald-300);
}
.nameplate.spotlit {
  border-color: var(--p-amber-400);
  box-shadow: 0 0 0 1px var(--p-amber-400);
}
.nameplate.dim {
  opacity: 0.55;
}
.seat-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nameplate b {
  background: var(--p-emerald-400);
  color: #09090b;
  min-width: 20px;
  line-height: 20px;
  padding-inline: 2px;
  border-radius: 12px;
}
</style>
