<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from "vue";
import { avatarEmojis, isAvatarEmoji, type AvatarEmoji } from "@shared/types";
import { activeSeasonalSets } from "@shared/seasonalAvatars";
import MemberAvatar from "@/components/MemberAvatar.vue";
import RefreshIcon from "@primeicons/vue/refresh";
import TimesIcon from "@primeicons/vue/times";

/**
 * The avatar grid under the join form's name field: whatever is in season
 * (around a US holiday, or winter) on top, then initials and the year-round
 * emoji, then a field for any other emoji from the device's own emoji
 * keyboard. Picking keeps it open so people can try a few;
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
const fieldId = useId();

// Read once per opening: the picker is short-lived, so it never straddles midnight in practice.
const inSeason = activeSeasonalSets(new Date());
const seasonalEmojis = [...new Set(inSeason.flatMap((set) => set.emojis))];
const seasonCaption = inSeason.map((set) => set.name).join(" · ");

const suggested = new Set<string>([...seasonalEmojis, ...avatarEmojis]);

// The field shows the avatar whenever it is one the grids don't offer.
const anyEmoji = ref("");
const anyEmojiInvalid = ref(false);
watch(
  () => props.avatar,
  (avatar) => {
    anyEmoji.value = avatar && !suggested.has(avatar) ? avatar : "";
    anyEmojiInvalid.value = false;
  },
  { immediate: true },
);
const wearingAnyEmoji = computed(() => !!props.avatar && anyEmoji.value === props.avatar);

/**
 * Keeps the last emoji typed or pasted, so a second pick from the emoji
 * keyboard replaces the first and "go 🦊" still lands on the fox.
 */
function onAnyEmojiInput(event: Event) {
  const input = event.target as HTMLInputElement;
  const graphemes = [
    ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(input.value),
  ];
  const emoji = graphemes.map(({ segment }) => segment).findLast(isAvatarEmoji);
  if (emoji) {
    input.value = anyEmoji.value = emoji;
    anyEmojiInvalid.value = false;
    emit("pick", emoji);
  } else {
    anyEmoji.value = input.value;
    anyEmojiInvalid.value = input.value.trim() !== "";
  }
}

// Where the OS keeps its emoji keyboard; phones have an emoji key.
const keyboardHint = (() => {
  const platform = navigator.platform ?? "";
  if (/iPhone|iPad|Android/i.test(navigator.userAgent))
    return "Use the emoji key on your keyboard.";
  if (/Mac/i.test(platform)) return "Press Ctrl + Cmd + Space for the emoji keyboard.";
  if (/Win/i.test(platform)) return "Press Win + . for the emoji keyboard.";
  return "Paste an emoji from anywhere.";
})();

function surpriseMe() {
  const pool = [...seasonalEmojis, ...avatarEmojis].filter((emoji) => emoji !== props.avatar);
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

    <section v-if="seasonalEmojis.length" class="season" aria-label="In season">
      <p class="season-caption">
        <span>In season</span>
        {{ seasonCaption }}
      </p>
      <div class="picker-grid">
        <button
          v-for="emoji in seasonalEmojis"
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
    </section>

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

    <div class="any-emoji">
      <label :for="`${fieldId}-input`">Any emoji</label>
      <input
        :id="`${fieldId}-input`"
        :value="anyEmoji"
        :class="{ worn: wearingAnyEmoji }"
        :aria-invalid="anyEmojiInvalid"
        :aria-describedby="`${fieldId}-hint`"
        type="text"
        inputmode="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="🙂"
        @input="onAnyEmojiInput"
      />
      <p :id="`${fieldId}-hint`" :class="{ invalid: anyEmojiInvalid }">
        {{
          anyEmojiInvalid ? "That isn't an emoji. Try one from the emoji keyboard." : keyboardHint
        }}
      </p>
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

.season {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  padding-bottom: 0.85rem;
  border-bottom: 1px dashed var(--p-content-border-color);
}

.season-caption {
  margin: 0;
  color: var(--p-text-muted-color);
  font-size: 0.75rem;
  line-height: 1.4;

  span {
    margin-right: 0.35rem;
    color: var(--p-primary-color);
    font-weight: 700;
  }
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

.any-emoji {
  display: grid;
  grid-template-columns: auto 3rem 1fr;
  align-items: center;
  gap: 0.6rem;

  label {
    color: var(--p-text-muted-color);
    font-size: 0.72rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  input {
    width: 3rem;
    height: 2.4rem;
    padding: 0;
    border: 1px solid var(--p-content-border-color);
    border-radius: 0.5rem;
    background: transparent;
    color: var(--p-text-color);
    font: inherit;
    font-size: 1.35rem;
    text-align: center;

    &::placeholder {
      opacity: 0.35;
    }

    &:focus-visible {
      outline: 2px solid var(--p-primary-color);
      outline-offset: 1px;
    }

    &.worn {
      border-color: var(--p-primary-color);
      background: color-mix(in srgb, var(--p-primary-color) 16%, transparent);
    }

    &[aria-invalid="true"] {
      border-color: var(--p-red-400);
    }
  }

  p {
    margin: 0;
    color: var(--p-text-muted-color);
    font-size: 0.75rem;
    line-height: 1.4;

    &.invalid {
      color: var(--p-red-400);
    }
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
