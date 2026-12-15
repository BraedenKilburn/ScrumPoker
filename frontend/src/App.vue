<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import { useRoute } from "vue-router";
import GlobalNavbar from "@/components/GlobalNavbar.vue";
import GlobalFooter from "@/components/GlobalFooter.vue";

// Toasts only fire from a room session, well after first paint, so the
// Toast component loads in its own chunk instead of the entry bundle.
const Toast = defineAsyncComponent(() => import("primevue/toast"));

const route = useRoute();
// Room views fill the window and bring their own header.
const isFullScreen = computed(() => !!route.meta.fullScreen);
</script>

<template>
  <GlobalNavbar v-if="!isFullScreen" />
  <RouterView class="main" :class="{ 'main--no-nav': isFullScreen }" />
  <GlobalFooter v-if="!isFullScreen" />
  <Toast />
</template>

<style scoped>
.main {
  min-height: calc(100vh - var(--nav-height) - var(--footer-height));
}

.main--no-nav {
  min-height: 100vh;
}
</style>
