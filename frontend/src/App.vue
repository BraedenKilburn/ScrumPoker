<script setup lang="ts">
import { computed, defineAsyncComponent, provide, onBeforeUnmount, watch } from "vue";
import { createRoomLifetime, roomLifetime } from "@/composables/roomLifetime";
import { useRoute } from "vue-router";
import GlobalNavbar from "@/components/GlobalNavbar.vue";
import GlobalFooter from "@/components/GlobalFooter.vue";

// Toasts only fire from a room session, well after first paint, so the
// Toast component loads in its own chunk instead of the entry bundle.
const Toast = defineAsyncComponent(() => import("primevue/toast"));

const route = useRoute();
const rooms = createRoomLifetime();
provide(roomLifetime, rooms);
// Only close a session after navigation succeeds, including browser Back.
watch(
  () => route.fullPath,
  () => {
    const inRoom = route.name === "Room" || route.name === "Table3DRoom";
    rooms.leaveUnless(inRoom ? String(route.params.id) : undefined);
  },
  { flush: "sync" },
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
  <Toast />
</template>

<style scoped>
.main {
  min-height: calc(100dvh - var(--nav-height) - var(--footer-height));
}

.main--no-nav {
  min-height: 100dvh;
}
</style>
