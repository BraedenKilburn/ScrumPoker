/**
 * A deploy replaces every hashed chunk, so a tab opened before it can't load
 * the routes it hasn't visited yet. Loading the page from the server once
 * brings the new chunks.
 */
const reloadedForKey = "stale-tab-reload";

// Chromium, Firefox, Safari, then Vite's own error for a chunk's stylesheet.
const chunkLoadError =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

type MarkerStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Whether this failed navigation should load `path` from the server. True at
 * most once per path until a navigation succeeds, so chunks that stay missing
 * can't loop. Storage arrives as a getter because reading it can throw too;
 * without a marker to stop the second try, there is no first one.
 */
export function claimReload(
  error: unknown,
  path: string,
  online: boolean,
  storage: () => MarkerStorage,
): boolean {
  if (!online || !(error instanceof Error) || !chunkLoadError.test(error.message)) return false;
  try {
    if (storage().getItem(reloadedForKey) === path) return false;
    storage().setItem(reloadedForKey, path);
    return true;
  } catch {
    return false;
  }
}

/** A navigation worked: a later deploy may reload for the same path again. */
export function releaseReload(storage: () => MarkerStorage): void {
  try {
    storage().removeItem(reloadedForKey);
  } catch {
    // Blocked storage never held a marker.
  }
}
