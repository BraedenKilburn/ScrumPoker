<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  decks,
  defaultDeckId,
  isDeckId,
  normalizeRoomId,
  type AvatarEmoji,
  type DeckId,
  type ParticipantRole,
} from "@shared/types";
import AvatarChooser from "@/components/AvatarChooser.vue";
import RoleToggle from "@/components/RoleToggle.vue";
import TableDeckOption from "@/components/TableDeckOption.vue";
import { useRecentRooms } from "@/composables/useRecentRooms";
import { generateRoomId, useRoomProbe } from "@/composables/useRoomProbe";
import { loadAvatar, saveAvatar } from "@/modules/avatarPreference";
import { usernameKey } from "@/modules/constants";
import { readStored } from "@/modules/deviceStorage";
import type { TableScene } from "@/modules/table3d/scene";
import { useRootStore } from "@/stores/root";
import SparklesIcon from "@primeicons/vue/sparkles";

/** The 3D frontend's join form, over a table that previews your avatar as you type. */
const props = defineProps<{ scene: TableScene }>();

const route = useRoute();
const router = useRouter();
const store = useRootStore();
const { save: saveRecentRoom } = useRecentRooms();

// A link to a room lands here for a name first, carrying the room along.
const { room: linkedRoom, deck: linkedDeck, role: linkedRole } = route.query;
const username = ref(readStored(usernameKey) ?? "");
const roomId = ref(typeof linkedRoom === "string" ? linkedRoom : "");
const role = ref<ParticipantRole>(linkedRole === "spectator" ? "spectator" : "voter");
const pickedDeck = ref<DeckId>(
  typeof linkedDeck === "string" && isDeckId(linkedDeck) ? linkedDeck : defaultDeckId,
);
const avatar = ref<AvatarEmoji | null>(loadAvatar());
watch(avatar, saveAvatar);

const { probe, resolvedAction } = useRoomProbe(roomId);
// A room that is already open has its deck; show that one, not a choice.
const roomDeck = computed(() => (probe.value?.exists ? probe.value.deck : null));
const deckFixed = computed(() => resolvedAction.value === "join");

watch(
  [username, avatar],
  () => props.scene.showLobby({ name: username.value, avatar: avatar.value }),
  { immediate: true },
);
void props.scene.enterLobby();

const submitLabel = computed(() => {
  const id = normalizeRoomId(roomId.value).toUpperCase();
  const suffix = role.value === "spectator" ? " as spectator" : "";
  if (!id) return `Create new room${suffix} →`;
  if (!resolvedAction.value) return `Continue${suffix} →`;
  return `${deckFixed.value ? "Join" : "Create"} ${id}${suffix} →`;
});

function submit() {
  if (!username.value) return;
  // Put a phone's keyboard away now, so the table is measured without it.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  store.setUsername(username.value);
  const id = normalizeRoomId(roomId.value) || generateRoomId();
  // Safe to send for a room that turns out to exist: the server ignores it.
  const deck = roomDeck.value ?? pickedDeck.value;
  const spectating = role.value === "spectator" ? { role: "spectator" as const } : {};
  saveRecentRoom({ id, username: username.value, joinedAt: Date.now(), deck, ...spectating });
  router.push({ name: "Table3DRoom", params: { id }, query: { deck, ...spectating } });
}
</script>

<template>
  <main class="lobby">
    <div class="lobby-inner">
      <div class="hero">
        <span class="chip">
          <SparklesIcon class="pi" aria-hidden="true" />
          No sign-up. No tracking.
        </span>
        <h1>Plan poker,<br /><span class="accent">without the</span> <i>fluff.</i></h1>
        <p>
          Pick a name, share a room ID, and pull up a chair. Throw your card on the table, flip them
          all at once, or just sit in and watch.
        </p>
      </div>

      <form class="join glass" autocomplete="off" @submit.prevent="submit">
        <div>
          <p class="over">Get started</p>
          <h2>Join or create a room</h2>
        </div>

        <div class="name-row">
          <AvatarChooser v-model="avatar" :name="username" inline />
          <label class="field">
            <span>Display name</span>
            <InputText v-model.trim="username" autocomplete="nickname" :autofocus="!username" />
          </label>
        </div>

        <label class="field">
          <span>Room ID</span>
          <InputText v-model.trim="roomId" autocomplete="off" />
        </label>

        <div class="group">
          <span id="table-deck-label" class="over">Deck</span>
          <div class="decks" role="radiogroup" aria-labelledby="table-deck-label">
            <TableDeckOption
              v-for="deck in decks"
              :key="deck.id"
              :deck="deck"
              :selected="(roomDeck ?? pickedDeck) === deck.id"
              :disabled="deckFixed"
              @select="pickedDeck = deck.id"
            />
          </div>
          <p v-if="deckFixed" class="deck-note">This room is open and already has its deck.</p>
        </div>

        <div class="group">
          <span class="over" aria-hidden="true">Join as</span>
          <RoleToggle v-model="role" />
        </div>

        <button
          type="submit"
          class="btn submit"
          :class="role === 'spectator' ? 'btn-spectator' : 'btn-primary'"
          :disabled="!username"
        >
          {{ submitLabel }}
        </button>
      </form>
    </div>
  </main>
</template>

<style scoped>
.lobby {
  position: absolute;
  inset: 0;
  z-index: 6;
  box-sizing: border-box;
  display: grid;
  place-items: center;
  padding: 2rem 3rem;
  overflow: auto;
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--p-surface-950) 92%, transparent) 0%,
    color-mix(in srgb, var(--p-surface-950) 60%, transparent) 55%,
    color-mix(in srgb, var(--p-surface-950) 35%, transparent) 100%
  );

  @media (max-width: 900px) {
    place-items: start center;
    padding: 1.25rem;
  }
}

/* The shell's view transition: the lobby lifts away as the camera moves in. */
.table-view-enter-active,
.table-view-leave-active {
  transition:
    opacity 0.55s ease,
    transform 0.55s ease;
}

.table-view-enter-from,
.table-view-leave-to {
  opacity: 0;
  transform: scale(1.04);
}

.table-view-leave-active {
  pointer-events: none;
}

.lobby-inner {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 31rem;
  align-items: center;
  gap: 4rem;
  width: 100%;
  max-width: 74rem;

  @media (max-width: 900px) {
    grid-template-columns: minmax(0, 1fr);
    gap: 1.5rem;
  }
}

.hero {
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    margin-bottom: 1.8rem;
    padding: 0.45rem 0.8rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--p-emerald-400) 14%, transparent);
    color: var(--p-emerald-300);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  h1 {
    margin: 0;
    font-size: clamp(2.6rem, 5.6vw, 4.5rem);
    font-weight: 800;
    letter-spacing: -0.01em;
    line-height: 0.96;
  }

  .accent {
    color: var(--p-primary-color);
  }

  p {
    max-width: 32rem;
    margin: 1.6rem 0 0;
    color: var(--p-text-muted-color);
    font-size: 1.15rem;
    line-height: 1.55;
  }

  @media (max-width: 900px) {
    .chip {
      margin-bottom: 1rem;
    }

    h1 {
      font-size: 2.4rem;
    }

    p {
      display: none;
    }
  }
}

.join {
  display: flex;
  flex-direction: column;
  gap: 1.15rem;
  min-width: 0;
  padding: 1.8rem;
  border-radius: 1.4rem;

  h2 {
    margin: 0.45rem 0 0;
    font-size: 1.6rem;
    line-height: 1.15;
  }

  @media (max-width: 480px) {
    padding: 1.25rem;
  }
}

.name-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 0.85rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;

  span {
    color: var(--p-text-muted-color);
    font-size: 0.78rem;
    font-weight: 700;
  }

  .p-inputtext {
    height: 2.9rem;
    padding: 0 0.9rem;
    border-color: var(--p-surface-600);
    border-radius: 0.65rem;
    background: var(--p-surface-950);
    font-weight: 600;

    &:hover,
    &:focus {
      border-color: var(--p-primary-color);
    }

    &:focus {
      box-shadow: 0 0 0 0.2rem color-mix(in srgb, var(--p-primary-color) 20%, transparent);
    }
  }
}

.group {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.decks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.6rem;
}

.deck-note {
  margin: 0;
  color: var(--p-text-muted-color);
  font-size: 0.78rem;
}

.btn.submit {
  width: 100%;
  height: 3rem;
  font-size: 1rem;
}
</style>
