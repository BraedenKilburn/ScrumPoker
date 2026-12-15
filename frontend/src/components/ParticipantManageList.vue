<script setup lang="ts">
import { computed } from "vue";
import type { RoomMember, SpectatorMember } from "@/modules/roomState";
import MemberAvatar from "@/components/MemberAvatar.vue";
import CrownIcon from "@primeicons/vue/crown";
import EyeIcon from "@primeicons/vue/eye";
import TrashIcon from "@primeicons/vue/trash";

const props = defineProps<{
  members: RoomMember[];
  spectators?: SpectatorMember[];
  /** True while the room isn't connected: management actions would go nowhere. */
  disabled?: boolean;
}>();

const emit = defineEmits<{
  transferAdmin: [name: string];
  removeParticipant: [name: string];
}>();

// The room orders revealed votes by rank. Keep action buttons in name order
// so changing a vote never moves another participant under the pointer.
const manageableMembers = computed(() =>
  [
    ...props.members
      .filter((member) => !member.isCurrentUser)
      .map((member) => ({ ...member, isSpectator: false })),
    ...(props.spectators ?? [])
      .filter((spectator) => !spectator.isCurrentUser)
      .map((spectator) => ({ ...spectator, isSpectator: true })),
  ].sort(
    (a, b) => a.name.localeCompare(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  ),
);
</script>

<template>
  <div v-if="manageableMembers.length" class="manage">
    <ul>
      <li v-for="m in manageableMembers" :key="m.name">
        <MemberAvatar class="avatar" :name="m.name" :avatar="m.avatar" />
        <span class="name">
          <span class="name-text" :title="m.name">{{ m.name }}</span>
          <!-- An <svg> shows no tooltip for a title attribute, so the
                   label and tooltip live on a wrapper. -->
          <span v-if="m.isSpectator" role="img" aria-label="Spectating" title="Spectating">
            <EyeIcon class="pi role-eye" />
          </span>
        </span>
        <button
          class="icon-btn"
          type="button"
          :aria-label="`Make ${m.name} admin`"
          :disabled="m.isAdmin || disabled"
          :title="m.isAdmin ? 'Already admin' : 'Make admin'"
          @click="emit('transferAdmin', m.name)"
        >
          <CrownIcon class="pi" />
        </button>
        <button
          class="icon-btn danger"
          type="button"
          :aria-label="`Remove ${m.name} from the room`"
          title="Remove participant"
          :disabled="disabled"
          @click="emit('removeParticipant', m.name)"
        >
          <TrashIcon class="pi" />
        </button>
      </li>
    </ul>
  </div>
  <p v-else class="empty">No other participants yet.</p>
</template>

<style scoped>
.manage {
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  li {
    display: grid;
    grid-template-columns: auto 1fr auto auto;
    align-items: center;
    gap: 0.25rem;
    padding: 0.5rem 0.6rem 0.5rem 0.8rem;
    transition: background 0.15s ease;

    & + li {
      border-top: 1px solid var(--p-content-border-color);
    }

    &:hover {
      background: var(--p-content-hover-background);
    }
  }

  .avatar {
    width: 2.1rem;
    height: 2.1rem;
    margin-right: 0.55rem;
    border-radius: 0.5rem;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #0a0a0a;
    font-weight: 800;
    font-size: 0.75rem;
    font-family: ui-monospace, monospace;
  }

  .name {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
    font-size: 0.95rem;
    font-weight: 600;

    .name-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .role-eye {
      display: block;
      font-size: 0.8rem;
      color: var(--p-text-muted-color);
    }
  }

  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2.5rem;
    height: 2.5rem;
    border: none;
    border-radius: 0.6rem;
    background: transparent;
    color: var(--p-text-muted-color);
    cursor: pointer;
    transition:
      color 0.15s ease,
      background 0.15s ease;

    &:hover:not(:disabled) {
      background: color-mix(in srgb, var(--ink-amber) 15%, transparent);
      color: var(--ink-amber);
    }

    &.danger:hover:not(:disabled) {
      background: color-mix(in srgb, var(--ink-red) 15%, transparent);
      color: var(--ink-red);
    }

    &:focus-visible {
      outline: 2px solid var(--p-primary-color);
      outline-offset: -2px;
    }

    &:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
  }
}

.empty {
  margin: 0;
  padding: 1.25rem 1rem;
  color: var(--p-text-muted-color);
  font-size: 0.9rem;
  text-align: center;
}
</style>
