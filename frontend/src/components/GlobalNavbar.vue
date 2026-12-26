<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import ThemePreferenceControl from "@/components/ThemePreferenceControl.vue";
import { prefetchTable } from "@/router/routes";
import ArrowUpRightIcon from "@primeicons/vue/arrow-up-right";

// Room ID display
const route = useRoute();
const roomId = computed(() => route.params.id);
</script>

<template>
  <nav>
    <router-link :to="{ name: 'Home' }" class="logo"> Scrum Poker </router-link>
    <div class="nav-links">
      <p v-if="roomId">
        Room ID: <strong>{{ roomId }}</strong>
      </p>
      <router-link
        :to="{ name: 'Table3DLobby' }"
        aria-label="3D table"
        @pointerenter="prefetchTable"
        @focus="prefetchTable"
        >3D<span class="wide">&nbsp;table</span></router-link
      >
      <ThemePreferenceControl compact />
      <a href="https://github.com/BraedenKilburn/ScrumPoker" target="_blank" rel="noopener">
        GitHub <ArrowUpRightIcon class="pi" aria-hidden="true" />
      </a>
    </div>
  </nav>
</template>

<style scoped>
nav {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: center;
  height: var(--nav-height);
  padding: 1rem;

  .logo {
    font-weight: 800;
  }

  .nav-links {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: clamp(1rem, 4vw, 2rem);
  }

  p {
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--p-text-muted-color);
  }

  a {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--p-text-muted-color);
    font-size: 0.9rem;
    white-space: nowrap;
  }

  /* Room ID, the appearance control and GitHub don't all fit beside the
     logo on a phone; the page under the navbar names the room anyway. */
  @media (max-width: 540px) {
    p,
    .wide {
      display: none;
    }
  }

  @media (max-width: 380px) {
    padding-inline: 0.5rem;
    gap: 0.5rem;

    .nav-links {
      gap: 0.5rem;
    }

    a > .pi {
      display: none;
    }
  }
}
</style>
