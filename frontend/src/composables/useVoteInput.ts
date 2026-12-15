import { ref, watch, type Ref } from "vue";
import { typeCard } from "@/modules/table3d/seating";

/** A short pause distinguishes a single card like 1 from the start of 13. */
const TYPING_PAUSE_MS = 700;

export function useVoteInput(session: {
  canVote: Ref<boolean>;
  points: Ref<readonly string[]>;
  vote: (card: string) => void;
}) {
  const pending = ref("");
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(timer);
    pending.value = "";
  }

  function play(card: string) {
    cancel();
    if (session.canVote.value) session.vote(card);
  }

  function flush() {
    const card = pending.value;
    if (session.points.value.includes(card)) play(card);
    else cancel();
  }

  function typeKey(key: string) {
    if (!session.canVote.value) return;
    const result = typeCard(pending.value, key, session.points.value);
    if (result.play) return play(result.play);
    cancel();
    pending.value = result.pending;
    if (result.pending) timer = setTimeout(flush, TYPING_PAUSE_MS);
  }

  // Even a brief lock or disconnect invalidates the unfinished vote.
  const stop = watch(session.canVote, cancel, { flush: "sync" });
  function dispose() {
    stop();
    cancel();
  }

  return { pending, play, typeKey, flush, cancel, dispose };
}
