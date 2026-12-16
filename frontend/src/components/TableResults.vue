<script setup lang="ts">
import { computed } from "vue";
import ChevronDownIcon from "@primeicons/vue/chevron-down";
import { deckTone, toneColor } from "@/modules/deckTone";
import type { DiscussionFocus, Estimate, RoundResult } from "@/modules/roundResult";
import type { RoomMember } from "@/modules/roomState";

/** The panel that slides in once the cards are over: what the round says. */
const props = defineProps<{
  result: RoundResult;
  cards: readonly string[];
  members: readonly RoomMember[];
  focus: DiscussionFocus | null;
  canReset: boolean;
}>();
/** Down to the headline, so the people behind the panel can be seen. */
const minimized = defineModel<boolean>("minimized", { default: false });
const emit = defineEmits<{ newRound: []; pick: [focus: DiscussionFocus] }>();

const tone = (card: string) => toneColor(deckTone(card, props.cards));
const mostPlayed = computed(() => Math.max(1, ...props.result.counts.map(({ count }) => count)));

const advice = computed(() => {
  const { consensus, estimates, spread, low, high } = props.result;
  if (!low || !high) return "No numbers on the table this time.";
  if (consensus) return "Everyone agrees. Lock it in and move on.";
  if (estimates === 1) return "Only one estimate on the table.";
  if (spread <= 1) return "Close. A quick chat should settle it.";
  return "Wide spread. Ask each end why.";
});

/** The two people to hear from, when the spread is worth talking through. */
const speakers = computed(() => {
  const { spread, low, high } = props.result;
  return spread > 1 && low && high
    ? [
        { label: "Lowest", ...low },
        { label: "Highest", ...high },
      ]
    : [];
});
const called = ({ name, isCurrentUser }: Pick<Estimate, "name" | "isCurrentUser">) =>
  isCurrentUser ? "You" : name;
const votersOf = (value: string) =>
  props.members
    .filter(({ point }) => point === value)
    .map(called)
    .join(", ");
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
            <button
              v-for="{ value, count } in result.counts"
              :key="value"
              type="button"
              class="row"
              :aria-pressed="focus?.value === value && !focus.name"
              :aria-label="`${value}: ${count} ${count === 1 ? 'vote' : 'votes'}, ${votersOf(value)}`"
              :title="votersOf(value)"
              @click="emit('pick', { value })"
            >
              <span class="card" :style="{ color: tone(value) }">{{ value }}</span>
              <span class="track" aria-hidden="true">
                <i :style="{ width: `${(count / mostPlayed) * 100}%`, background: tone(value) }" />
              </span>
              <span>{{ count }}</span>
              <span v-if="focus?.value === value && !focus.name" class="names">{{
                votersOf(value)
              }}</span>
            </button>
          </div>
          <p class="advice">{{ advice }}</p>
          <div v-if="speakers.length" class="speakers">
            <button
              v-for="speaker in speakers"
              :key="speaker.label"
              type="button"
              class="speaker"
              :aria-pressed="focus?.name === speaker.name"
              @click="emit('pick', { value: speaker.point, name: speaker.name })"
            >
              <span class="over">{{ speaker.label }} · {{ speaker.point }}</span>
              <span class="speaker-name">{{ called(speaker) }}</span>
            </button>
          </div>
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
  gap: 0.7rem;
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
  gap: 0.1rem;
}

.row,
.speaker {
  border: 1px solid transparent;
  border-radius: 0.6rem;
  background: transparent;
  color: var(--p-surface-300);
  font: inherit;
  text-align: left;
  cursor: pointer;

  &:hover {
    background: var(--p-surface-800);
  }

  &[aria-pressed="true"] {
    border-color: var(--p-amber-400);
    background: color-mix(in srgb, var(--p-amber-400) 12%, transparent);
  }

  &:focus-visible {
    outline: 2px solid var(--p-primary-color);
    outline-offset: -2px;
  }
}

.names {
  grid-column: 2 / -1;
  overflow-wrap: anywhere;
}

.speakers {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.5rem;
}

.speaker {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
  padding: 0.35rem 0.65rem;
  border-color: var(--p-surface-700);
}

.speaker-name {
  overflow: hidden;
  color: var(--p-text-color);
  font-size: 0.88rem;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row {
  display: grid;
  grid-template-columns: 2.4rem 1fr 1.2rem;
  align-items: center;
  gap: 0.2rem 0.55rem;
  padding: 0.2rem 0.4rem;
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

/* On a phone the full pill reaches over the people across the table. */
@media (max-width: 640px) {
  .results.minimized .headline span {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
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
