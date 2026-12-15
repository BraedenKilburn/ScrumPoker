<script setup lang="ts">
import type { Deck } from "@shared/types";
import { deckTone, toneColor } from "@/modules/deckTone";

/** The 3D lobby's deck tile: DeckOptionCard's choice at a quarter the size. */
const props = defineProps<{ deck: Deck; selected: boolean; disabled?: boolean }>();
const emit = defineEmits<{ select: [] }>();

const FAN_DEGREES = 28;

function cardStyle(card: string, index: number) {
  const along = props.deck.cards.length > 1 ? index / (props.deck.cards.length - 1) : 0.5;
  const fromMiddle = along - 0.5;
  return {
    left: `calc((100% - 1.45rem) * ${along})`,
    background: toneColor(deckTone(card, props.deck.cards)),
    "--turn": `${fromMiddle * FAN_DEGREES}deg`,
    "--drop": `${(fromMiddle * 2) ** 2 * 5}px`,
  };
}
</script>

<template>
  <label class="deck" :class="{ selected, disabled }">
    <input
      type="radio"
      name="table-deck"
      :value="deck.id"
      :checked="selected"
      :disabled="disabled"
      :aria-label="`${deck.label}, ${deck.cards.length} cards: ${deck.cards.join(', ')}`"
      @change="emit('select')"
    />
    <span class="deck-head" aria-hidden="true">
      <span class="bullet" />
      <span class="name">{{ deck.label }}</span>
      <span class="count">{{ deck.cards.length }} cards</span>
    </span>
    <span class="hint" aria-hidden="true">{{ deck.hint }}</span>
    <span class="fan" aria-hidden="true">
      <i v-for="(card, index) in deck.cards" :key="card" :style="cardStyle(card, index)">{{
        card
      }}</i>
    </span>
  </label>
</template>

<style scoped>
.deck {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
  padding: 0.7rem 0.75rem 0.6rem;
  border-radius: 0.85rem;
  background: var(--surface-raised);
  /* An inset ring, so selecting a deck thickens it without moving anything. */
  box-shadow: inset 0 0 0 1px var(--p-content-border-color);
  cursor: pointer;
  transition:
    box-shadow 0.15s ease,
    background 0.15s ease,
    transform 0.15s ease;

  &:hover:not(.disabled, .selected) {
    box-shadow: inset 0 0 0 1px var(--p-surface-400);
  }

  &:hover:not(.disabled) {
    transform: translateY(-1px);
  }

  &.selected {
    background: color-mix(in srgb, var(--p-primary-color) 7%, var(--surface-raised));
    box-shadow: inset 0 0 0 2px var(--p-primary-color);
  }

  &.disabled {
    cursor: not-allowed;

    &:not(.selected) {
      opacity: 0.45;
    }
  }

  &:has(input:focus-visible) {
    outline: 2px solid var(--p-primary-color);
    outline-offset: 2px;
  }

  input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    opacity: 0;
  }
}

.deck-head {
  display: flex;
  align-items: center;
  gap: 0.45rem;

  .bullet {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    box-sizing: border-box;
    width: 0.95rem;
    height: 0.95rem;
    border: 2px solid var(--p-surface-500);
    border-radius: 50%;
  }

  .name {
    font-size: 0.9rem;
    font-weight: 700;
    white-space: nowrap;
  }

  .count {
    margin-left: auto;

    /* Two tiles across a phone leave no room beside the longer names. */
    @media (max-width: 480px) {
      display: none;
    }
  }
}

.selected .bullet {
  border-color: var(--p-primary-color);

  &::after {
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 50%;
    background: var(--p-primary-color);
    content: "";
  }
}

.count,
.hint {
  overflow: hidden;
  color: var(--p-text-muted-color);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.68rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hint {
  padding-left: 1.4rem;
}

.fan {
  position: relative;
  height: 2.9rem;
  margin: 0.45rem 0.2rem 0;

  i {
    position: absolute;
    top: 0.3rem;
    display: grid;
    place-items: center;
    width: 1.45rem;
    height: 2.05rem;
    border-radius: 0.3rem;
    box-shadow: -2px 2px 5px rgb(var(--shadow-color) / 40%);
    color: #0a0a0a;
    font-size: 0.62rem;
    font-style: normal;
    font-weight: 800;
    transform: translateY(var(--drop)) rotate(var(--turn));
    transform-origin: 50% 120%;
    transition: transform 0.25s cubic-bezier(0.2, 0.9, 0.3, 1.3);
  }
}

.deck:hover:not(.disabled) .fan i,
.selected .fan i {
  transform: translateY(var(--drop)) rotate(var(--turn)) translateY(-2px)
    rotate(calc(var(--turn) * 0.4));
}
</style>
