type DisconnectEntry = {
  timer: unknown;
  /** The departed socket's session id, kept so a removal can remember it. */
  session?: string;
};

type RemovalEntry = {
  timer: unknown;
  session: string;
  removedBy: string;
};

/**
 * The scheduling seam. Production passes real timers; tests pass a fake
 * clock so grace-period expiry is asserted by advancing time rather than
 * by sleeping. Mirrors the injectable clock in ReactionRateLimiter.
 */
export type Scheduler = {
  schedule(callback: () => void, delayMs: number): unknown;
  cancel(timer: unknown): void;
};

const realTimers: Scheduler = {
  schedule: (callback, delayMs) => setTimeout(callback, delayMs),
  cancel: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/**
 * Who is inside the disconnect grace period: a member of the room roster
 * with no live socket. Timer handles never escape — callers mark, cancel,
 * or ask, and the entry cleans itself up before onExpiry runs so the
 * callback sees consistent state.
 */
export class DisconnectManager {
  private disconnected = new Map<string, Map<string, DisconnectEntry>>();
  private removed = new Map<string, Map<string, RemovalEntry>>();

  constructor(private readonly scheduler: Scheduler = realTimers) {}

  markDisconnected(
    roomId: string,
    username: string,
    onExpiry: () => void,
    gracePeriodMs: number = 30_000,
    session?: string,
  ): void {
    if (!this.disconnected.has(roomId)) {
      this.disconnected.set(roomId, new Map());
    }

    const timer = this.scheduler.schedule(() => {
      this.disconnected.get(roomId)?.delete(username);
      if (this.disconnected.get(roomId)?.size === 0) {
        this.disconnected.delete(roomId);
      }
      onExpiry();
    }, gracePeriodMs);

    this.disconnected.get(roomId)!.set(username, { timer, session });
  }

  cancelDisconnect(roomId: string, username: string): boolean {
    const roomDisconnects = this.disconnected.get(roomId);
    if (!roomDisconnects) return false;

    const entry = roomDisconnects.get(username);
    if (!entry) return false;

    this.scheduler.cancel(entry.timer);
    roomDisconnects.delete(username);

    if (roomDisconnects.size === 0) {
      this.disconnected.delete(roomId);
    }

    return true;
  }

  isDisconnected(roomId: string, username: string): boolean {
    return this.disconnected.get(roomId)?.has(username) ?? false;
  }

  /** The session id of a member inside their grace period, if it had one. */
  absentSession(roomId: string, username: string): string | undefined {
    return this.disconnected.get(roomId)?.get(username)?.session;
  }

  /**
   * Remember that the admin removed this member's tab, so the tab's own
   * automatic reconnect is refused rather than silently rejoining. The
   * memory forgets itself after `ttlMs`. A missing session is never
   * remembered, because it could never match an arrival anyway.
   */
  rememberRemoval(
    roomId: string,
    username: string,
    session: string | undefined,
    removedBy: string,
    ttlMs: number = 30_000,
  ): void {
    if (!session) return;
    this.forgetRemoval(roomId, username);

    if (!this.removed.has(roomId)) {
      this.removed.set(roomId, new Map());
    }

    const timer = this.scheduler.schedule(() => {
      this.removed.get(roomId)?.delete(username);
      if (this.removed.get(roomId)?.size === 0) {
        this.removed.delete(roomId);
      }
    }, ttlMs);

    this.removed.get(roomId)!.set(username, { timer, session, removedBy });
  }

  /**
   * Who removed this name, if the arriving session is the removed tab.
   * A different (or missing) session is someone choosing to join afresh.
   */
  removedBy(roomId: string, username: string, session: string | undefined): string | undefined {
    const entry = this.removed.get(roomId)?.get(username);
    if (!entry || !session || entry.session !== session) return undefined;
    return entry.removedBy;
  }

  private forgetRemoval(roomId: string, username: string): void {
    const roomRemovals = this.removed.get(roomId);
    const entry = roomRemovals?.get(username);
    if (!roomRemovals || !entry) return;

    this.scheduler.cancel(entry.timer);
    roomRemovals.delete(username);
    if (roomRemovals.size === 0) this.removed.delete(roomId);
  }

  /** Members inside their grace period across every room. */
  absentCount(): number {
    let total = 0;
    for (const room of this.disconnected.values()) total += room.size;
    return total;
  }

  /** A room ended: drop its grace entries and its removal memory. */
  clearRoom(roomId: string): void {
    for (const registry of [this.disconnected, this.removed]) {
      const entries = registry.get(roomId);
      if (!entries) continue;

      for (const entry of entries.values()) {
        this.scheduler.cancel(entry.timer);
      }

      registry.delete(roomId);
    }
  }
}
