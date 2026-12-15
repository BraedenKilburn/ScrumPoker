<script setup lang="ts">
import { computed } from "vue";
import ChevronDownIcon from "@primeicons/vue/chevron-down";
import { deckTone, toneColor } from "@/modules/deckTone";
import type { Estimate, RoundResult } from "@/modules/roundResult";

/** The panel that slides in once the cards are over: what the round says. */
const props = defineProps<{ result: RoundResult; cards: readonly string[]; canReset: boolean }>();
/** Down to the headline, so the people behind the panel can be seen. */
const minimized = defineModel<boolean>("minimized", { default: false });
const emit = defineEmits<{ newRound: [] }>();

const tone = (card: string) => toneColor(deckTone(card, props.cards));
const mostPlayed = computed(() => Math.max(1, ...props.result.counts.map(({ count }) => count)));

const advice = computed(() => {
  const { consensus, estimates, spread, low, high } = props.result;
  if (!low || !high) return "No numbers on the table this time.";
  if (consensus) return "Everyone agrees. Lock it in and move on.";
  if (estimates === 1) return "Only one estimate on the table.";
  if (spread <= 1) return "Close. A quick chat should settle it.";
  const who = ({ name, point, isCurrentUser }: Estimate) =>
    `${isCurrentUser ? "yourself" : name} (${point})`;
  return `Wide spread. Hear from ${who(low)} and ${who(high)}.`;
});
</script>

<template>
  <aside class="results glass" :class="{ minimized }" aria-label="Results">
    <div class="head">
      <h2 v-if="!minimized" class="over">Results</h2>
      <div v-else class="headline">
        <strong :style="{ color: result.suggested ? tone(result.suggested) : undefined }">{{
          result.headline
        }}</strong>
        <span>{{ result.headlineLabel }}</span>
      </div>
      <span v-if="result.consensus" class="badge">🎉 Consensus</span>
      <button
        class="btn btn-ghost btn-icon toggle"
        type="button"
        aria-controls="results-details"
        :aria-expanded="!minimized"
        :aria-label="minimized ? 'Show results' : 'Minimize results'"
        :title="minimized ? 'Show results' : 'Minimize results'"
        @click="minimized = !minimized"
      >
        <ChevronDownIcon class="pi" aria-hidden="true" />
      </button>
    </div>
    <div id="results-details" class="details">
      <div class="clip">
        <div class="content">
          <div class="headline">
            <strong :style="{ color: result.suggested ? tone(result.suggested) : undefined }">{{
              result.headline
            }}</strong>
            <span>{{ result.headlineLabel }}</span>
          </div>
          <div v-if="result.suggested" class="suggested">
            Suggested estimate
            <span class="card" :style="{ color: tone(result.suggested) }">{{
              result.suggested
            }}</span>
          </div>
          <div class="distribution">
            <div v-for="{ value, count } in result.counts" :key="value" class="row">
              <span class="card" :style="{ color: tone(value) }">{{ value }}</span>
              <span class="track" aria-hidden="true">
                <i :style="{ width: `${(count / mostPlayed) * 100}%`, background: tone(value) }" />
              </span>
              <span>{{ count }}</span>
            </div>
          </div>
          <p class="advice">{{ advice }}</p>
          <button v-if="canReset" class="btn btn-amber" type="button" @click="emit('newRound')">
            New round
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.results {
  box-sizing: border-box;
  padding: 1.1rem;
  overflow: auto;
  /* Lets the width animate to max-content; without support it just snaps. */
  interpolate-size: allow-keywords;
  transition:
    width 0.28s ease,
    padding 0.28s ease;
  animation: slide-in 0.45s cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
}

/* A grid row can animate between its content's height and nothing. */
.details {
  display: grid;
  grid-template-rows: 1fr;
  /* Takes the panel's width without adding to it, so the pill fits its headline. */
  width: 0;
  min-width: 100%;
  transition:
    grid-template-rows 0.28s ease,
    opacity 0.28s ease,
    visibility 0.28s;
}

.clip {
  min-height: 0;
  overflow: hidden;
}

/* Keeps its width as the panel narrows, so the text doesn't rewrap on the way. */
.content {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  min-width: min(16.6rem, calc(100vw - 4.5rem));
  padding-top: 0.6rem;
}

.head {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  white-space: nowrap;

  .headline {
    animation: fade-in 0.28s ease both;
  }
}

.btn.toggle {
  width: 2rem;
  height: 2rem;
  margin-left: auto;

  .pi {
    transform: rotate(180deg);
    transition: transform 0.28s ease;
  }
}

.results.minimized {
  width: max-content;
  padding: 0.5rem 0.6rem 0.5rem 1rem;

  .details {
    visibility: hidden;
    grid-template-rows: 0fr;
    opacity: 0;
  }

  .toggle .pi {
    transform: none;
  }

  .head strong {
    font-size: 1.4rem;
  }
}

.badge {
  padding: 0.3rem 0.65rem;
  border-radius: 999px;
  background: var(--p-emerald-400);
  color: #0a0a0a;
  font-size: 0.75rem;
  font-weight: 800;
}

.headline {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;

  strong {
    font-size: 2.6rem;
    font-weight: 800;
    line-height: 1;
  }

  span {
    color: var(--p-text-muted-color);
    font-size: 0.85rem;
    font-weight: 600;
  }
}

.suggested {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  color: var(--p-surface-300);
  font-size: 0.85rem;
}

/* Takes its border from its ink, so one tone sets both. */
.card {
  box-sizing: border-box;
  display: grid;
  place-items: center;
  width: 2.4rem;
  height: 1.9rem;
  border: 2px solid;
  border-radius: 0.4rem;
  background: var(--p-content-background);
  font-size: 0.85rem;
  font-weight: 800;
}

.distribution {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.row {
  display: grid;
  grid-template-columns: 2.4rem 1fr 1.2rem;
  align-items: center;
  gap: 0.55rem;
  color: var(--p-surface-300);
  font-size: 0.8rem;
}

.track {
  height: 0.55rem;
  overflow: hidden;
  border-radius: 999px;
  background: var(--p-surface-800);

  i {
    display: block;
    height: 100%;
    border-radius: 999px;
    transform-origin: left;
    animation: grow 0.6s cubic-bezier(0.2, 0.9, 0.3, 1) both;
  }
}

.advice {
  margin: 0;
  color: var(--p-surface-300);
  font-size: 0.88rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

@keyframes fade-in {
  from {
    opacity: 0;
  }
}

@keyframes slide-in {
  from {
    opacity: 0;
    transform: translateX(24px) scale(0.97);
  }
}

@keyframes grow {
  from {
    transform: scaleX(0);
  }
}
</style>
