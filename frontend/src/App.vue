<script setup lang="ts">
import { computed, defineAsyncComponent, provide, onBeforeUnmount, ref, watch } from "vue";
import { createRoomLifetime, roomLifetime } from "@/composables/roomLifetime";
import { useRoute } from "vue-router";
import GlobalNavbar from "@/components/GlobalNavbar.vue";
import GlobalFooter from "@/components/GlobalFooter.vue";

// Keep the host alive after the first room so notices survive navigation home.
const hasVisitedRoom = ref(false);
const Toast = defineAsyncComponent(() => import("primevue/toast"));

const route = useRoute();
const rooms = createRoomLifetime();
provide(roomLifetime, rooms);
// Only close a session after navigation succeeds, including browser Back.
watch(
  () => route.fullPath,
  () => {
    const inRoom = route.name === "Room" || route.name === "Table3DRoom";
    if (inRoom) hasVisitedRoom.value = true;
    rooms.leaveUnless(inRoom ? String(route.params.id) : undefined);
  },
  { flush: "sync", immediate: true },
);
onBeforeUnmount(() => rooms.leaveUnless());
// Room views fill the window and bring their own header.
const isFullScreen = computed(() => !!route.meta.fullScreen);
</script>

<template>
  <GlobalNavbar v-if="!isFullScreen" />
  <RouterView
    :key="route.name === 'Room' ? String(route.params.id) : undefined"
    class="main"
    :class="{ 'main--no-nav': isFullScreen }"
  />
  <GlobalFooter v-if="!isFullScreen" />
  <Toast v-if="hasVisitedRoom" />
</template>

<style scoped>
.main {
  min-height: calc(100dvh - var(--nav-height) - var(--footer-height));
}

.main--no-nav {
  min-height: 100dvh;
}
</style>
