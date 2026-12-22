<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from "vue";
import { useRoute } from "vue-router";
import { holdAppearance } from "@/composables/useAppearance";
import { createTableScene, type TableScene } from "@/modules/table3d/scene";

/**
 * Shell of the 3D frontend: owns the canvas and the scene, which outlive
 * the lobby and the room so moving between them is one camera move. The
 * child views get the scene as a prop, once it exists.
 */
const FONT_WAIT_MS = 2500;

const route = useRoute();
const canvas = useTemplateRef("canvas");
const scene = shallowRef<TableScene | null>(null);
const unsupported = ref(false);
let unmounted = false;

// The table is lit for the dark only, so its panels are dark too.
const releaseAppearance = holdAppearance("dark");

onMounted(async () => {
  // Card faces are drawn once into textures, so the font has to be in first.
  const faces = [800, 700].map((weight) =>
    document.fonts.load(`${weight} 32px "Open Sans Variable"`),
  );
  await Promise.race([
    Promise.allSettled(faces),
    new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
  ]);
  if (unmounted || !canvas.value) return;
  let table: TableScene | undefined;
  try {
    table = createTableScene(canvas.value);
    await table.warm();
    if (unmounted) table.dispose();
    else scene.value = table;
  } catch (error) {
    table?.dispose();
    console.error("3D table could not start:", error);
    unsupported.value = true;
  }
});

onBeforeUnmount(() => {
  unmounted = true;
  scene.value?.dispose();
  releaseAppearance();
});
</script>

<template>
  <div class="table-3d">
    <canvas
      ref="canvas"
      class="table-canvas"
      aria-label="3D poker table. Use the card buttons, tap a card, or drag it onto the felt to vote."
    />

    <RouterView v-if="scene" v-slot="{ Component }">
      <Transition name="table-view">
        <component :is="Component" :key="String(route.params.id)" :scene="scene" />
      </Transition>
    </RouterView>

    <Transition name="table-loading">
      <div v-if="!scene" class="table-loading">
        <p v-if="unsupported" class="no-webgl">
          The 3D table could not start WebGL. Try another browser, enable hardware acceleration, or
          <RouterLink
            :to="
              route.params.id || route.query.room
                ? {
                    name: 'Room',
                    params: { id: String(route.params.id || route.query.room) },
                    query: route.query,
                  }
                : { name: 'Home' }
            "
            >use the classic table</RouterLink
          >.
        </p>
        <div v-else role="status">
          <div class="deal" aria-hidden="true"><i /><i /><i /></div>
          Setting the table…
        </div>
      </div>
    </Transition>
  </div>
</template>

<!-- Unscoped but nested under .table-3d: the pieces the lobby, the room and
     the results panel share. -->
<style>
/* Nothing to scroll behind the table: a drag must not move the page on iOS. */
html:has(.table-3d) {
  overflow: hidden;
  overscroll-behavior: none;
}

.table-3d {
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: var(--p-surface-950);
  color: var(--p-text-color);
  /* Quick taps on the controls are taps, not a double-tap zoom. */
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;

  .table-canvas {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
    outline: none;
  }

  .glass {
    border: 1px solid var(--p-content-border-color);
    border-radius: 1rem;
    background: color-mix(in srgb, var(--surface-panel) 80%, transparent);
    box-shadow:
      0 1px 0 rgb(var(--edge-highlight) / 6%) inset,
      0 1.5rem 4rem rgb(var(--shadow-color) / 45%);
    backdrop-filter: blur(14px);
  }

  .over {
    margin: 0;
    color: var(--p-text-muted-color);
    font-size: 0.72rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    height: 2.5rem;
    padding: 0 1rem;
    border: 1px solid transparent;
    border-radius: 999px;
    color: #0a0a0a;
    font: inherit;
    font-size: 0.9rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
    transition:
      transform 0.15s ease,
      filter 0.15s ease,
      box-shadow 0.2s ease;

    &:hover:not(:disabled) {
      filter: brightness(1.08);
      transform: translateY(-1px);
    }

    &:active:not(:disabled) {
      transform: translateY(1px);
    }

    &:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
  }

  .btn-primary {
    background: linear-gradient(110deg, var(--p-emerald-400), var(--p-green-400));
  }

  .btn-spectator {
    background: linear-gradient(
      110deg,
      var(--p-violet-400),
      color-mix(in srgb, var(--p-violet-400) 45%, var(--p-amber-400))
    );
  }

  .btn-amber {
    background: linear-gradient(135deg, var(--p-amber-400), var(--p-amber-500));
  }

  .btn-ghost {
    border-color: var(--p-content-border-color);
    background: color-mix(in srgb, var(--p-content-background) 75%, transparent);
    color: var(--p-surface-200);

    &:hover:not(:disabled) {
      border-color: var(--p-surface-400);
    }
  }

  .btn-icon {
    width: 2.5rem;
    padding: 0;
  }

  button:focus-visible {
    outline: 2px solid var(--p-primary-color);
    outline-offset: 2px;
  }
}
</style>

<style scoped>
.table-loading {
  position: absolute;
  inset: 0;
  z-index: 9;
  display: grid;
  place-items: center;
  background: var(--p-surface-950);
  color: var(--p-text-muted-color);
  font-weight: 600;

  .no-webgl {
    max-width: 24rem;
    padding: 1rem;
    line-height: 1.6;
    text-align: center;

    a {
      color: var(--p-primary-color);
    }
  }

  .deal {
    display: flex;
    justify-content: center;
    gap: 0.4rem;
    margin-bottom: 1rem;

    i {
      width: 1.6rem;
      height: 2.3rem;
      border-radius: 0.3rem;
      background: linear-gradient(135deg, var(--p-emerald-400), var(--p-amber-400));
      animation: deal 1s ease-in-out infinite;

      &:nth-child(2) {
        animation-delay: 0.12s;
      }

      &:nth-child(3) {
        animation-delay: 0.24s;
      }
    }
  }
}

.table-loading-leave-active {
  transition: opacity 0.5s ease;
}

.table-loading-leave-to {
  opacity: 0;
}

@keyframes deal {
  50% {
    transform: translateY(-10px) rotate(8deg);
  }
}
</style>
