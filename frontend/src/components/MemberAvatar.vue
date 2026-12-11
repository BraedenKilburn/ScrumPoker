<script setup lang="ts">
import { computed } from "vue";
import type { AvatarEmoji } from "@shared/types";
import { getAvatarColor, getInitials, paletteVar } from "@/modules/avatarColor";

/**
 * A member's face: their emoji on a tint of their name's hue, or their
 * initials on the solid hue. The host sizes it (width, height, radius,
 * font-size) through its own class; the emoji scales off that font-size.
 * Decorative — the name always sits next to it.
 */
const props = defineProps<{ name: string; avatar?: AvatarEmoji | null }>();

const hue = computed(() => paletteVar[getAvatarColor(props.name)]);
const style = computed(() =>
  props.avatar
    ? {
        background: `color-mix(in srgb, ${hue.value} 18%, var(--p-content-background))`,
        border: `1px solid color-mix(in srgb, ${hue.value} 45%, transparent)`,
      }
    : { background: hue.value },
);
</script>

<template>
  <span class="member-avatar" :class="{ 'is-emoji': avatar }" :style="style" aria-hidden="true">
    <span v-if="avatar" class="emoji">{{ avatar }}</span>
    <template v-else>{{ getInitials(name) }}</template>
  </span>
</template>

<style scoped>
.member-avatar {
  box-sizing: border-box;
  flex-shrink: 0;

  .emoji {
    font-family: initial;
    font-size: 1.6em;
    line-height: 1;
  }
}
</style>
