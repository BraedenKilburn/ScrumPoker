import { effectScope, type InjectionKey } from "vue";
import { normalizeRoomId } from "@shared/types";
import type { useRoomSession } from "./useRoomSession";

type Session = ReturnType<typeof useRoomSession>;

/** One per app. The socket and its watchers outlive either rendering of this room. */
export function createRoomLifetime() {
  let active: { session: Session; stop: () => void } | undefined;
  function leaveUnless(id?: string) {
    if (!active || (id && active.session.roomId.value === normalizeRoomId(id))) return;
    active.session.teardownRoomSession();
    active.stop();
    active = undefined;
  }
  function open(id: string, create: () => Session): Session {
    leaveUnless(id);
    if (!active) {
      const scope = effectScope(true);
      active = { session: scope.run(create)!, stop: () => scope.stop() };
    }
    return active.session;
  }
  return { open, leaveUnless };
}

export const roomLifetime: InjectionKey<ReturnType<typeof createRoomLifetime>> =
  Symbol("room lifetime");
