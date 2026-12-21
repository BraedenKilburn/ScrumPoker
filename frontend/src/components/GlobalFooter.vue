<script setup lang="ts">
import packageJson from "../../package.json";
</script>

<template>
  <footer>
    <span>Created by Braeden Kilburn</span>
    <span class="meta">
      <RouterLink to="/privacy">privacy</RouterLink>
      <span aria-hidden="true">.</span>
      v{{ packageJson.version }}
      <span aria-hidden="true">.</span>
      <a href="https://github.com/BraedenKilburn/ScrumPoker" target="_blank" rel="noopener">
        open source
      </a>
    </span>
  </footer>
</template>

<style scoped>
footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.25rem 1rem;
  min-height: var(--footer-height);
  padding: 0.5rem 1rem;
  border-top: 1px solid var(--p-content-border-color);
  color: var(--p-text-muted-color);
  font-size: 0.82rem;

  .meta {
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    white-space: nowrap;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }

  a {
    color: inherit;
  }
}
</style>
