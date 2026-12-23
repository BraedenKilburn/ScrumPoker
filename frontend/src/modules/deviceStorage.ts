/**
 * `localStorage` that never throws. Browsers can block it (site data turned
 * off, some private windows) or refuse a write (full), and a preference that
 * can't be saved must not stop someone joining a room.
 */

/** The stored value, null when there is none, or undefined when storage is blocked. */
export function readStored(key: string): string | null | undefined {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

/** Saves the value if the browser allows it. */
export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept: the choice still applies until the page closes.
  }
}
