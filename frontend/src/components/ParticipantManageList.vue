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
          {{ m.name }}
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
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  li {
    display: grid;
    grid-template-columns: auto 1fr auto auto;
    align-items: center;
    gap: 0.6rem;
    min-height: 2.75rem;
  }

  .avatar {
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 0.4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #0a0a0a;
    font-weight: 800;
    font-size: 0.7rem;
    font-family: ui-monospace, monospace;
  }

  .name {
    font-size: 0.9rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;

    .role-eye {
      margin-left: 0.35rem;
      font-size: 0.7rem;
      color: var(--p-text-muted-color);
    }
  }

  .icon-btn {
    background: transparent;
    border: 1px solid var(--p-content-border-color);
    color: var(--p-text-muted-color);
    width: 2rem;
    height: 2rem;
    border-radius: 0.5rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition:
      color 0.15s ease,
      border-color 0.15s ease;

    &:hover:not(:disabled) {
      color: var(--p-text-color);
      border-color: var(--p-text-color);
    }

    &.danger:hover:not(:disabled) {
      color: var(--ink-red);
      border-color: var(--p-red-400);
    }

    &:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
  }
}

.empty {
  margin: 0;
  padding: 1rem 0;
  color: var(--p-text-muted-color);
  text-align: center;
}
</style>
