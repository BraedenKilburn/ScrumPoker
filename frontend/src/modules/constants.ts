export const usernameKey = "username";
export const soundCuesKey = "sound-cues-enabled";
export const themePreferenceKey = "theme-preference";
/** Per-tab session id for a room; `sessionStorage`, so it survives a reload. */
export const sessionIdStorageKey = (roomId: string) => `room-session:${roomId}`;
