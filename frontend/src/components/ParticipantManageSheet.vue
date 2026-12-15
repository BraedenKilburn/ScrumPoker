<script setup lang="ts">
import Drawer from "primevue/drawer";
import type { RoomMember, SpectatorMember } from "@/modules/roomState";
import ParticipantManageList from "@/components/ParticipantManageList.vue";
import UsersIcon from "@primeicons/vue/users";

defineProps<{
  visible: boolean;
  members: RoomMember[];
  spectators?: SpectatorMember[];
  /** True while the room isn't connected: management actions would go nowhere. */
  disabled?: boolean;
}>();

const emit = defineEmits<{
  "update:visible": [v: boolean];
  transferAdmin: [name: string];
  removeParticipant: [name: string];
}>();
</script>

<template>
  <Drawer
    :visible="visible"
    position="bottom"
    :pt="{ root: { class: 'admin-drawer' } }"
    @update:visible="(v: boolean) => emit('update:visible', v)"
  >
    <template #header>
      <div class="sheet-header">
        <span class="label"><UsersIcon class="pi" /> MANAGE PARTICIPANTS</span>
      </div>
    </template>

    <div class="sheet-body">
      <ParticipantManageList
        :members="members"
        :spectators="spectators"
        :disabled="disabled"
        @transfer-admin="emit('transferAdmin', $event)"
        @remove-participant="emit('removeParticipant', $event)"
      />
    </div>
  </Drawer>
</template>

<style>
.p-component.p-drawer.admin-drawer {
  border: none;
  border-top-left-radius: 1.25rem;
  border-top-right-radius: 1.25rem;
  height: auto;
  max-height: 70vh;
}
</style>

<style scoped>
.sheet-header .label {
  display: flex;
  gap: 0.5rem;
  justify-content: center;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: var(--ink-amber);
}

.sheet-body {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding-bottom: 1rem;
}
</style>
