<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { reactionEmojis, type DeckId, type ReactionEmoji } from "@shared/types";
import MemberAvatar from "@/components/MemberAvatar.vue";
import ParticipantManageList from "@/components/ParticipantManageList.vue";
import RoomSettingsDialog from "@/components/RoomSettingsDialog.vue";
import TableResults from "@/components/TableResults.vue";
import type { RoomReaction } from "@/composables/useReactions";
import { useRoomSession } from "@/composables/useRoomSession";
import { useTableFeed } from "@/composables/useTableFeed";
import { useVoteInput } from "@/composables/useVoteInput";
import { reactionLabels } from "@/modules/reactionLabels";
import { roundResult, type Estimate } from "@/modules/roundResult";
import type { TableRoom, TableScene } from "@/modules/table3d/scene";
import BullseyeIcon from "@primeicons/vue/bullseye";
import CheckIcon from "@primeicons/vue/check";
import ChevronDownIcon from "@primeicons/vue/chevron-down";
import CloneIcon from "@primeicons/vue/clone";
import CogIcon from "@primeicons/vue/cog";
import EyeIcon from "@primeicons/vue/eye";
import LockIcon from "@primeicons/vue/lock";
import UnlockIcon from "@primeicons/vue/unlock";
import QuestionCircleIcon from "@primeicons/vue/question-circle";
import RefreshIcon from "@primeicons/vue/refresh";
import SignOutIcon from "@primeicons/vue/sign-out";

/**
 * A room at the 3D table. The same session as RoomView drives it: this view
 * hands the scene what the session knows and turns clicks on the canvas
 * back into session actions.
 */
const props = defineProps<{ id: string; scene: TableScene }>();

const feed = useTableFeed();
const {
  adminUsername,
  avatarModel,
  canReact,
  canVote,
  enableVoteInput,
  connectionStatus,
  copiedRoomLink,
  deck,
  hasVotes,
  isAdmin,
  isConnected,
  isSpectator,
  isVoter,
  members,
  pointEstimate,
  points,
  reactionBursts,
  roomId,
  soundCuesEnabled,
  notificationsEnabled,
  notificationsUnavailable,
  notificationDescription,
  spectatorMembers,
  totalCount,
  username,
  votedCount,
  votesLocked,
  votesVisible,
  changeDeck,
  copyRoomLink,
  handleRemoveParticipant,
  leaveRoom,
  makeAdmin,
  sendReaction,
  startNewRound,
  teardownRoomSession,
  toggleNotifications,
  toggleSoundCues,
  toggleVoteLock,
  toggleVoteVisibility,
  vote,
} = useRoomSession(props.id, { homeRoute: "Table3DLobby", onNotice: feed.push });

const { pending: pendingCard, typeKey, cancel: cancelPending } = enableVoteInput(useVoteInput);

// ── The table ──

const tableRoom = computed<TableRoom>(() => ({
  roomId: roomId.value,
  me: username.value,
  isVoter: isVoter.value,
  voters: members.value,
  deck: points.value,
  revealed: votesVisible.value,
}));

/** Set once the cards have turned over, so the panel never spoils them. */
const cardsTurned = ref(false);
const result = computed(() => roundResult(members.value, points.value));

props.scene.setHandlers({
  onPlay: vote,
  onPickMember: (name) => sendReaction(reaction.value, name),
  onRevealed: () => {
    cardsTurned.value = true;
    remarkOnResult();
  },
});

const stopTable = watch(tableRoom, (room) => props.scene.setRoom(room), { immediate: true });

// The first snapshot says which chair is ours.
const stopSeating = watch(
  () => isVoter.value || isSpectator.value,
  (seated) => {
    if (!seated) return;
    stopSeating();
    void props.scene.takeSeat(isVoter.value, 1.6);
    const name = roomId.value.toUpperCase();
    feed.push(isVoter.value ? `Welcome to ${name}, ${username.value}!` : `Watching ${name}`);
  },
);

watch(votesVisible, (visible) => {
  if (!visible) cardsTurned.value = false;
});

function remarkOnResult() {
  const { consensus, estimates, spread, suggested, low, high } = result.value;
  if (consensus) {
    props.scene.celebrate();
    feed.push(`Consensus on ${suggested}! 🎉`);
  } else if (low && high && estimates > 1) {
    const who = ({ name, isCurrentUser }: Estimate) => (isCurrentUser ? "you" : name);
    feed.push(
      spread <= 1
        ? "Close call. A quick chat should settle it."
        : `Wide spread. Hear from ${who(low)} and ${who(high)}.`,
    );
  }
}

// ── Voting ──

const allIn = computed(() => totalCount.value > 0 && votedCount.value === totalCount.value);

watch(pendingCard, (card) => props.scene.highlightCard(card || null));

const revealButton = useTemplateRef("revealButton");
const canReveal = computed(
  () => isConnected.value && (hasVotes.value || points.value.includes(pendingCard.value)),
);

function reveal() {
  if (isAdmin.value && !votesVisible.value) toggleVoteVisibility();
}

function newRound() {
  if (isAdmin.value && votesVisible.value) startNewRound();
}

watch(allIn, (everyone) => {
  if (everyone && isAdmin.value && !votesVisible.value) {
    feed.push("Everyone's in. Time to reveal!");
  }
});

const hint = computed(() => {
  if (connectionStatus.value === "reconnecting") return "Connection lost. Reconnecting…";
  if (votesVisible.value || !(isVoter.value || isSpectator.value)) return "";
  if (allIn.value) {
    return isAdmin.value
      ? "Everyone's in. Press R or hit Reveal."
      : `Everyone's in. Waiting for ${adminUsername.value} to reveal.`;
  }
  if (isSpectator.value) return "You're watching. Click a teammate to throw a reaction.";
  if (votesLocked.value) return "The votes are locked.";
  if (!pointEstimate.value) return "Pick a card from your hand, or type its number.";
  return "Click another card to change your vote or your played card to withdraw.";
});

// ── Reactions ──

const reaction = ref<ReactionEmoji>("🎉");
const splats = ref<{ id: number; emoji: string; left: string; top: string }[]>([]);

/** The viewer's own untargeted reactions, popping up over their avatar. */
const pops = ref<{ id: number; emoji: string }[]>([]);
// On a phone the open panel covers the people on that side of the table.
const reactionsMinimized = ref(matchMedia("(max-width: 640px)").matches);

/** Reacts for the whole room, and readies the same emoji for throwing at someone. */
function chooseReaction(emoji: ReactionEmoji) {
  reaction.value = emoji;
  sendReaction(emoji);
}

let lastReactionId = 0;
const stopReactions = watch(reactionBursts, (bursts) => {
  for (const burst of bursts) {
    if (burst.id <= lastReactionId) continue;
    lastReactionId = burst.id;
    void showReaction(burst);
  }
});

async function showReaction({ id, emoji, who, from, target }: RoomReaction) {
  if (!target) {
    feed.push(`${who} reacted ${emoji}`);
    if (from === username.value) pops.value.push({ id, emoji });
    else props.scene.popReaction(emoji, from);
    return;
  }
  const atMe = target === username.value;
  feed.push(`${who} threw ${emoji} at ${atMe ? "you" : target}`);
  await props.scene.throwReaction(emoji, from, target);
  if (!atMe) return;
  const within = (min: number, max: number) => `${min + Math.random() * (max - min)}%`;
  splats.value.push({ id, emoji, left: within(32, 68), top: within(30, 55) });
}

function clearPop(id: number) {
  pops.value = pops.value.filter((pop) => pop.id !== id);
}

function clearSplat(id: number) {
  splats.value = splats.value.filter((splat) => splat.id !== id);
}

// ── Chrome ──

const helpOpen = ref(false);
/** Kept from round to round: whoever wants the table clear wants it clear next time too. */
const resultsMinimized = ref(false);
const settingsOpen = ref(false);
const settingsButton = useTemplateRef("settingsButton");
const spectatorNames = computed(() => spectatorMembers.value.map(({ name }) => name).join(", "));

function confirmDeck(next: DeckId) {
  if (isAdmin.value && next !== deck.value) changeDeck(next);
  settingsOpen.value = false;
}

function resetView() {
  void props.scene.takeSeat(isVoter.value);
}

function onKeydown(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
  if (settingsOpen.value) return;
  if ((event.target as Element | null)?.closest("input, textarea, select")) return;
  const key = event.key.toLowerCase();
  if (/^[\d?/]$/.test(key)) return typeKey(key);
  if (key === "r") return reveal();
  // Native activation will click Reveal, which also commits the pending vote.
  if ((key === "enter" || key === " ") && event.target === revealButton.value) return;
  if (key !== "shift") cancelPending();
  if (key === "n") newRound();
  else if (key === "v") resetView();
  else if (key === "escape") helpOpen.value = false;
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  feed.dispose();
});

onBeforeRouteLeave(() => {
  // Teardown forgets our name; without this the table would redraw without us.
  stopTable();
  stopSeating();
  stopReactions();
  teardownRoomSession();
});
</script>

<template>
  <main class="room">
    <header class="top glass" aria-label="Room controls">
      <span class="logo">Scrum Poker</span>
      <button class="room-chip" type="button" title="Copy room link" @click="copyRoomLink">
        <span class="room-name">{{ roomId.toUpperCase() }}</span>
        <component :is="copiedRoomLink ? CheckIcon : CloneIcon" class="pi" aria-hidden="true" />
      </button>
      <span class="spacer" />
      <span class="count" :class="{ all: allIn }" role="status">
        <span class="dot" aria-hidden="true" />
        {{ votedCount }}/{{ totalCount }} <span class="wide-only">voted</span>
      </span>
      <span v-if="isSpectator" class="watching">
        <EyeIcon class="pi" aria-hidden="true" />
        <span class="wide-only">Spectating</span>
      </span>
      <span
        v-if="spectatorMembers.length && !isSpectator"
        class="count spectators"
        :title="`Watching: ${spectatorNames}`"
      >
        <EyeIcon class="pi" aria-hidden="true" />
        {{ spectatorMembers.length }} watching
      </span>
      <template v-if="isAdmin">
        <button
          type="button"
          class="btn btn-icon"
          :class="votesLocked ? 'btn-amber' : 'btn-ghost'"
          :aria-label="votesLocked ? 'Unlock votes' : 'Lock votes'"
          :title="votesLocked ? 'Unlock votes' : 'Lock votes'"
          :disabled="!isConnected || (!votesLocked && !hasVotes)"
          @click="toggleVoteLock"
        >
          <component :is="votesLocked ? LockIcon : UnlockIcon" class="pi" aria-hidden="true" />
        </button>
        <button
          v-if="!votesVisible"
          ref="revealButton"
          class="btn btn-primary"
          :class="{ pulse: allIn }"
          type="button"
          aria-label="Reveal"
          :disabled="!canReveal"
          @click="reveal"
        >
          <EyeIcon class="pi" aria-hidden="true" />
          <span class="wide-only">Reveal</span>
        </button>
        <button
          v-else
          class="btn btn-amber pulse"
          type="button"
          aria-label="New round"
          :disabled="!isConnected"
          @click="newRound"
        >
          <RefreshIcon class="pi" aria-hidden="true" />
          <span class="wide-only">New round</span>
        </button>
      </template>
      <button
        class="btn btn-ghost btn-icon"
        type="button"
        aria-label="Reset camera view"
        title="Reset view (V)"
        @click="resetView"
      >
        <BullseyeIcon class="pi" aria-hidden="true" />
      </button>
      <button
        ref="settingsButton"
        class="btn btn-ghost btn-icon"
        type="button"
        aria-label="Settings"
        aria-haspopup="dialog"
        title="Settings"
        :aria-expanded="settingsOpen"
        @click="settingsOpen = true"
      >
        <CogIcon class="pi" aria-hidden="true" />
      </button>
      <button
        class="btn btn-ghost btn-icon"
        type="button"
        aria-label="How to play"
        title="How to play"
        :aria-expanded="helpOpen"
        @click="helpOpen = !helpOpen"
      >
        <QuestionCircleIcon class="pi" aria-hidden="true" />
      </button>
      <button
        class="btn btn-ghost btn-icon"
        type="button"
        aria-label="Leave room"
        title="Leave room"
        @click="leaveRoom"
      >
        <SignOutIcon class="pi" aria-hidden="true" />
      </button>
    </header>

    <nav class="reactions glass" :class="{ minimized: reactionsMinimized }" aria-label="Reactions">
      <div class="me-spot">
        <MemberAvatar class="me" :name="username" :avatar="avatarModel" />
        <span
          v-for="pop in pops"
          :key="pop.id"
          class="pop"
          aria-hidden="true"
          @animationend="clearPop(pop.id)"
        >
          {{ pop.emoji }}
        </span>
      </div>
      <button
        v-for="emoji in reactionEmojis"
        :key="emoji"
        type="button"
        class="react"
        :aria-label="`React with ${reactionLabels[emoji]}`"
        :aria-pressed="reaction === emoji"
        :disabled="!canReact"
        title="React. Click a teammate to throw it at them."
        @click="chooseReaction(emoji)"
      >
        {{ emoji }}
      </button>
      <button
        class="btn btn-ghost btn-icon toggle"
        type="button"
        :aria-expanded="!reactionsMinimized"
        :aria-label="reactionsMinimized ? 'Show all reactions' : 'Minimize reactions'"
        :title="reactionsMinimized ? 'Show all reactions' : 'Minimize reactions'"
        @click="reactionsMinimized = !reactionsMinimized"
      >
        <ChevronDownIcon class="pi" aria-hidden="true" />
      </button>
    </nav>

    <!-- The hand for keyboards and screen readers: focusing a card lifts it on the table. -->
    <div v-if="isVoter" class="hand-buttons" role="group" aria-label="Your hand">
      <button
        v-for="card in points"
        :key="card"
        type="button"
        :aria-label="`Vote ${card}`"
        :aria-pressed="pointEstimate === card"
        :disabled="!canVote"
        @click="vote(card)"
        @focus="scene.highlightCard(card)"
        @blur="scene.highlightCard(null)"
      />
    </div>

    <div class="hint glass" :class="{ low: isSpectator }" :hidden="!hint" aria-live="polite">
      {{ hint }}
    </div>

    <TransitionGroup tag="div" name="feed" class="feed" aria-live="polite">
      <div v-for="item in feed.items.value" :key="item.id">{{ item.text }}</div>
    </TransitionGroup>

    <TableResults
      v-if="votesVisible && cardsTurned"
      v-model:minimized="resultsMinimized"
      class="side-panel"
      :result="result"
      :cards="points"
      :can-reset="isAdmin && isConnected"
      @new-round="newRound"
    />

    <div v-if="helpOpen" class="help side-panel glass" role="dialog" aria-label="How to play">
      <p class="over">How to play</p>
      <ul>
        <li v-if="isVoter">
          Click a card in your hand to vote, or type its number (<kbd>1</kbd> <kbd>3</kbd> for 13).
          <kbd>?</kbd> plays the unsure card, and for T-shirt sizes <kbd>1</kbd> is XS. Click
          another card to change your vote. Click your played card to withdraw, even after reveal.
        </li>
        <li v-if="isAdmin"><kbd>R</kbd> reveals, <kbd>N</kbd> starts a new round.</li>
        <li v-else>{{ adminUsername }} runs the room and reveals when everyone's in.</li>
        <li>Drag to orbit the table, scroll or pinch to zoom, <kbd>V</kbd> to snap back.</li>
        <li>Click a reaction on the left to react. Click a teammate to throw it at them.</li>
      </ul>
    </div>

    <RoomSettingsDialog
      v-model:visible="settingsOpen"
      :is-admin="isAdmin"
      :current-deck="deck"
      :deck-change-disabled="!isConnected"
      :sound-enabled="soundCuesEnabled"
      :notifications-enabled="notificationsEnabled"
      :notifications-unavailable="notificationsUnavailable"
      :notification-description="notificationDescription"
      hide-appearance
      @toggle-notifications="toggleNotifications"
      @toggle-sound="toggleSoundCues"
      @change-deck="confirmDeck"
      @after-hide="settingsButton?.focus()"
    >
      <template #participants>
        <p v-if="members.length + spectatorMembers.length > 1" class="manage-hint">
          The crown transfers your admin role. The trash icon removes someone from the room.
        </p>
        <ParticipantManageList
          :members="members"
          :spectators="spectatorMembers"
          :disabled="!isConnected"
          @transfer-admin="makeAdmin"
          @remove-participant="handleRemoveParticipant"
        />
      </template>
    </RoomSettingsDialog>

    <div class="splats" aria-hidden="true">
      <span
        v-for="splat in splats"
        :key="splat.id"
        class="splat"
        :style="{ left: splat.left, top: splat.top }"
        @animationend="clearSplat(splat.id)"
      >
        {{ splat.emoji }}
      </span>
    </div>
  </main>
</template>

<style scoped>
.manage-hint {
  margin: 0 0 0.75rem;
  color: var(--p-text-muted-color);
  font-size: 0.9rem;
  line-height: 1.5;
}

/* A layer over the canvas: only the pieces themselves take the pointer. */
.room {
  --edge: 0.9rem;
  --below-top: 4.9rem;

  position: absolute;
  inset: 0;
  z-index: 3;
  overflow: hidden;
  pointer-events: none;

  .top,
  .reactions,
  .side-panel {
    pointer-events: auto;
  }
}

.top {
  position: absolute;
  top: var(--edge);
  right: var(--edge);
  left: var(--edge);
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.45rem 0.5rem 0.45rem 0.55rem;
  border-radius: 999px;

  .logo {
    flex-shrink: 0;
    padding-inline: 0.6rem 0.2rem;
    font-size: 1rem;
    font-weight: 800;
  }

  .spacer {
    flex: 1;
  }
}

.room-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  height: 2rem;
  padding: 0 0.7rem;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--p-emerald-400) 14%, transparent);
  color: var(--p-emerald-300);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;

  .room-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pi {
    flex-shrink: 0;
  }
}

.count,
.watching {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.4rem;
  height: 2.5rem;
  padding: 0 0.85rem;
  border-radius: 999px;
  font-size: 0.82rem;
  font-weight: 700;
  white-space: nowrap;
}

.count {
  background: color-mix(in srgb, var(--p-surface-800) 80%, transparent);
  color: var(--p-surface-300);

  .dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--p-amber-400);
  }

  &.all .dot {
    background: var(--p-emerald-400);
  }
}

.watching {
  background: color-mix(in srgb, var(--p-violet-400) 16%, transparent);
  color: var(--p-violet-300);
}

.pulse:not(:disabled) {
  animation: pulse 1.3s ease-in-out infinite;
}

.reactions {
  position: absolute;
  top: 50%;
  left: var(--edge);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0.5rem;
  transform: translateY(-50%);

  .me-spot {
    position: relative;
  }

  .pop {
    position: absolute;
    inset: 0;
    display: grid;
    /* The emoji is wider than the avatar: this centers what spills over too. */
    place-content: center;
    font-size: 2.6rem;
    line-height: 1;
    pointer-events: none;
    animation: pop 1.8s ease-out both;
  }

  .btn.toggle {
    width: 2rem;
    height: 2rem;
    margin-top: 0.4rem;

    .pi {
      transform: rotate(180deg);
      transition: transform 0.28s ease;
    }
  }

  /* Down to the avatar and the reaction a click on a teammate throws. */
  &.minimized {
    .react:not([aria-pressed="true"]) {
      visibility: hidden;
      height: 0;
      margin-top: 0;
      border-width: 0;
      opacity: 0;
    }

    .toggle .pi {
      transform: none;
    }
  }

  .me {
    display: grid;
    place-items: center;
    width: 2.3rem;
    height: 2.3rem;
    margin-bottom: 0.35rem;
    border-radius: 0.46rem;
    box-shadow: 0 2px 6px rgb(var(--shadow-color) / 35%);
    color: #0a0a0a;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.74rem;
    font-weight: 800;
  }
}

.react {
  display: grid;
  place-items: center;
  width: 2.6rem;
  height: 2.6rem;
  margin-top: 0.25rem;
  padding: 0;
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: 0.75rem;
  background: transparent;
  font: inherit;
  font-size: 1.35rem;
  cursor: pointer;
  transition:
    transform 0.12s ease,
    background 0.12s ease,
    height 0.28s ease,
    margin 0.28s ease,
    opacity 0.28s ease,
    visibility 0.28s;

  &:hover:not(:disabled) {
    background: var(--p-surface-800);
    transform: scale(1.12) rotate(-6deg);
  }

  &[aria-pressed="true"] {
    border-color: var(--p-primary-color);
    background: color-mix(in srgb, var(--p-primary-color) 16%, transparent);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.hand-buttons {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.hint {
  position: absolute;
  /* Just clear of the hand, which the scene sizes as a share of the height. */
  bottom: 23vh;
  left: 50%;
  box-sizing: border-box;
  width: max-content;
  max-width: calc(100vw - 2rem);
  padding: 0.5rem 1rem;
  border-radius: 999px;
  color: var(--p-surface-200);
  font-size: 0.85rem;
  font-weight: 600;
  text-align: center;
  transform: translateX(-50%);

  &.low {
    bottom: 1.2rem;
  }
}

.feed {
  position: absolute;
  top: var(--below-top);
  left: var(--below-top);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.35rem;
  max-width: min(22rem, 60vw);

  & > div {
    padding: 0.4rem 0.75rem;
    border: 1px solid var(--p-surface-800);
    border-radius: 0.6rem;
    background: color-mix(in srgb, var(--surface-panel) 82%, transparent);
    color: var(--p-surface-200);
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }
}

.feed-enter-active,
.feed-leave-active {
  transition:
    opacity 0.3s ease,
    transform 0.3s ease;
}

.feed-enter-from,
.feed-leave-to {
  opacity: 0;
  transform: translateX(-10px);
}

.side-panel {
  position: absolute;
  top: var(--below-top);
  right: var(--edge);
  width: min(19rem, calc(100vw - 2 * var(--edge)));
  max-height: calc(100vh - 6rem);
}

.help {
  z-index: 1;
  box-sizing: border-box;
  width: min(20rem, calc(100vw - 2 * var(--edge)));
  padding: 1rem 1.1rem;
  overflow: auto;

  ul {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0.6rem 0 0;
    padding: 0;
    color: var(--p-surface-300);
    font-size: 0.85rem;
    list-style: none;
  }

  kbd {
    display: inline-block;
    box-sizing: border-box;
    min-width: 1.4rem;
    padding: 0.05rem 0.35rem;
    border: 1px solid var(--p-surface-600);
    border-bottom-width: 2px;
    border-radius: 0.3rem;
    background: var(--p-content-background);
    color: var(--p-text-color);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.75rem;
    text-align: center;
  }
}

.splats {
  position: absolute;
  inset: 0;
  z-index: 2;
}

.splat {
  position: absolute;
  font-size: 9rem;
  line-height: 1;
  animation: splat 1.4s cubic-bezier(0.2, 0.9, 0.3, 1) both;
}

/* Too narrow for one row of cards: the hand stacks in two and stands taller. */
@media (max-aspect-ratio: 1 / 1) {
  .hint:not(.low) {
    bottom: 27vh;
  }
}

@media (max-width: 640px) {
  .top .logo,
  .spectators,
  .wide-only {
    display: none;
  }

  .top {
    gap: 0.2rem;

    .count,
    .watching,
    .room-chip {
      padding-inline: 0.35rem;
    }

    .btn {
      width: 2.25rem;
      height: 2.25rem;
      padding: 0;
    }
  }

  .reactions {
    top: 43%;
  }

  .hint {
    padding-inline: 0.75rem;
    font-size: 0.75rem;
  }
}

@keyframes pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--p-emerald-400) 60%, transparent);
  }

  50% {
    box-shadow: 0 0 0 12px transparent;
  }
}

@keyframes pop {
  0% {
    transform: scale(0);
  }

  16% {
    transform: scale(1.35) rotate(-8deg);
  }

  28%,
  65% {
    opacity: 1;
    transform: none;
  }

  100% {
    opacity: 0;
    transform: translateY(-1.6rem);
  }
}

@keyframes splat {
  0% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.2) rotate(-20deg);
  }

  18% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.15) rotate(6deg);
  }

  30% {
    transform: translate(-50%, -50%) scale(0.95) rotate(0);
  }

  75% {
    opacity: 1;
  }

  100% {
    opacity: 0;
    transform: translate(-50%, -30%) scale(0.9);
  }
}
</style>
