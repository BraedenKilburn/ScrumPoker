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

  function flush() {
    const card = pending.value;
    cancel();
    if (session.canVote.value && session.points.value.includes(card)) session.vote(card);
  }

  function typeKey(key: string) {
    if (!session.canVote.value) return;
    const result = typeCard(pending.value, key, session.points.value);
    cancel();
    if (result.play) return session.vote(result.play);
    pending.value = result.pending;
    if (result.pending) timer = setTimeout(flush, TYPING_PAUSE_MS);
  }

  // Even a brief lock or disconnect invalidates the unfinished vote.
  const stop = watch(session.canVote, cancel, { flush: "sync" });
  function dispose() {
    stop();
    cancel();
  }

  return { pending, typeKey, flush, cancel, dispose };
}
