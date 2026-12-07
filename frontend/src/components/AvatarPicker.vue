<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from "vue";
import { avatarEmojis, type AvatarEmoji } from "@shared/types";
import MemberAvatar from "@/components/MemberAvatar.vue";
import RefreshIcon from "@primeicons/vue/refresh";
import TimesIcon from "@primeicons/vue/times";

/**
 * The avatar grid under the join form's name field: initials first, then
 * every allowlisted emoji. Picking keeps it open so people can try a few;
 * Escape, the close button or a click outside dismisses it.
 */
const props = defineProps<{
  name: string;
  avatar: AvatarEmoji | null;
  /** Take a row in the host's layout instead of floating under it (dialogs clip overlays). */
  inline?: boolean;
}>();

const emit = defineEmits<{
  pick: [avatar: AvatarEmoji | null];
  close: [];
}>();

const panel = useTemplateRef("panel");

function surpriseMe() {
  const pool = avatarEmojis.filter((emoji) => emoji !== props.avatar);
  emit("pick", pool[Math.floor(Math.random() * pool.length)]);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") emit("close");
}

// The toggle button sits outside the panel and handles its own clicks, so
// it opts out with data-avatar-toggle rather than closing then reopening.
// An inline picker stays open: it is part of the layout, so closing it on
// pointerdown would shift whatever was clicked out from under the pointer.
function onPointerDown(event: PointerEvent) {
  if (props.inline) return;
  const target = event.target as Element | null;
  if (!target || panel.value?.contains(target) || target.closest("[data-avatar-toggle]")) return;
  emit("close");
}

onMounted(() => {
  document.addEventListener("keydown", onKeydown);
  document.addEventListener("pointerdown", onPointerDown);
});

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown);
  document.removeEventListener("pointerdown", onPointerDown);
});
</script>

<template>
  <div
    ref="panel"
    class="avatar-picker"
    :class="{ inline }"
    role="dialog"
    aria-label="Pick an avatar"
  >
    <div class="picker-head">
      <p>Pick an avatar</p>
      <div class="picker-actions">
        <button type="button" class="ghost" @click="surpriseMe()">
          <RefreshIcon class="pi" aria-hidden="true" />
          Surprise me
        </button>
        <button type="button" class="ghost icon-only" aria-label="Close" @click="emit('close')">
          <TimesIcon class="pi" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div class="picker-grid">
      <button
        type="button"
        class="cell"
        aria-label="Use initials"
        :aria-pressed="!avatar"
        @click="emit('pick', null)"
      >
        <MemberAvatar class="initials" :name="name" />
      </button>
      <button
        v-for="emoji in avatarEmojis"
        :key="emoji"
        type="button"
        class="cell"
        :aria-label="emoji"
        :aria-pressed="avatar === emoji"
        @click="emit('pick', emoji)"
      >
        {{ emoji }}
      </button>
    </div>

    <p class="picker-note">
      Shown on your seat instead of your initials. Saved on this device only.
    </p>
  </div>
</template>

<style scoped>
.avatar-picker {
  position: absolute;
  top: calc(100% + 0.6rem);
  left: 0;
  right: 0;
  z-index: 5;
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  padding: 1rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 1rem;
  background: var(--surface-panel);
  box-shadow:
    0 1px 0 rgb(var(--edge-highlight) / 8%) inset,
    0 1.5rem 4rem rgb(var(--shadow-color) / 45%);

  &.inline {
    position: static;
    /* Last, on its own row, whatever its place among the host's children. */
    order: 1;
    grid-column: 1 / -1;
    padding: 0.85rem;
    box-shadow: none;
  }
}

.picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;

  p {
    margin: 0;
    color: var(--p-text-muted-color);
    font-size: 0.72rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
}

.picker-actions {
  display: flex;
  gap: 0.4rem;
}

.ghost {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.6rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: transparent;
  color: var(--p-text-muted-color);
  font: inherit;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    color 0.15s ease,
    border-color 0.15s ease;

  &.icon-only {
    padding: 0.3rem 0.45rem;
  }

  .pi {
    font-size: 0.7rem;
  }

  &:hover,
  &:focus-visible {
    color: var(--p-text-color);
    border-color: var(--p-text-muted-color);
  }

  &:focus-visible {
    outline: 2px solid var(--p-primary-color);
    outline-offset: 1px;
  }
}

.picker-grid {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 0.3rem;
}

.cell {
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 0.5rem;
  background: transparent;
  font: inherit;
  font-size: 1.35rem;
  line-height: 1;
  cursor: pointer;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    transform 0.15s ease;

  &:hover:not([aria-pressed="true"]) {
    border-color: var(--p-text-color);
    background: var(--p-content-hover-background);
    transform: translateY(-2px);
  }

  &[aria-pressed="true"] {
    outline: 2px solid var(--p-primary-color);
    outline-offset: 0;
    background: color-mix(in srgb, var(--p-primary-color) 16%, transparent);
  }

  &:focus-visible {
    outline: 2px solid var(--p-primary-color);
    outline-offset: 1px;
  }

  .initials {
    display: grid;
    place-items: center;
    width: 70%;
    height: 70%;
    border-radius: 0.4rem;
    color: #0a0a0a;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.68rem;
    font-weight: 800;
  }
}

.picker-note {
  margin: 0;
  color: var(--p-text-muted-color);
  font-size: 0.78rem;
  line-height: 1.5;
}

@media (prefers-reduced-motion: reduce) {
  .cell:hover:not([aria-pressed="true"]) {
    transform: none;
  }
}
</style>
