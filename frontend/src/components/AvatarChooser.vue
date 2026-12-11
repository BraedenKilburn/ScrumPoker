<script setup lang="ts">
import { ref } from "vue";
import type { AvatarEmoji } from "@shared/types";
import AvatarPicker from "@/components/AvatarPicker.vue";
import MemberAvatar from "@/components/MemberAvatar.vue";
import PencilIcon from "@primeicons/vue/pencil";

/**
 * The avatar button that sits beside a name field, and the picker it
 * opens. Two roots on purpose: the host lays them out — Home floats the
 * picker under its name row (the row is `position: relative`), the room's
 * join dialog sets `inline` so the picker takes its own row in the grid.
 * The host sizes the button with `--avatar-size`.
 */
defineProps<{ name: string; inline?: boolean }>();
const avatar = defineModel<AvatarEmoji | null>({ required: true });

const open = ref(false);
</script>

<template>
  <button
    type="button"
    class="avatar-button"
    data-avatar-toggle
    aria-label="Change avatar"
    :aria-expanded="open"
    @click="open = !open"
  >
    <MemberAvatar class="avatar" :name="name" :avatar="avatar" />
    <span class="edit-badge"><PencilIcon class="pi" aria-hidden="true" /></span>
  </button>

  <AvatarPicker
    v-if="open"
    :name="name"
    :avatar="avatar"
    :inline="inline"
    @pick="avatar = $event"
    @close="open = false"
  />
</template>

<style scoped>
.avatar-button {
  --size: var(--avatar-size, 4.5rem);

  position: relative;
  padding: 0;
  border: 0;
  border-radius: calc(var(--size) * 0.19);
  background: transparent;
  cursor: pointer;
  transition: transform 0.15s ease;

  .avatar {
    display: grid;
    place-items: center;
    width: var(--size);
    height: var(--size);
    border-radius: calc(var(--size) * 0.19);
    color: #0a0a0a;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: calc(var(--size) * 0.32);
    font-weight: 800;
    letter-spacing: 0.02em;
    box-shadow: 0 4px 12px rgb(var(--shadow-color) / 30%);
  }

  .edit-badge {
    position: absolute;
    right: -6px;
    bottom: -6px;
    display: grid;
    place-items: center;
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 999px;
    background: var(--p-content-background);
    box-shadow: 0 0 0 1px var(--p-content-border-color);
    color: var(--p-text-muted-color);
    transition: color 0.15s ease;

    .pi {
      font-size: 0.65rem;
    }
  }

  &:hover:not([aria-expanded="true"]) {
    transform: translateY(-2px);
  }

  &:hover .edit-badge,
  &[aria-expanded="true"] .edit-badge {
    color: var(--p-text-color);
  }

  &[aria-expanded="true"],
  &:focus-visible {
    outline: 2px solid var(--p-primary-color);
    outline-offset: 2px;
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;

    &:hover:not([aria-expanded="true"]) {
      transform: none;
    }
  }
}
</style>
