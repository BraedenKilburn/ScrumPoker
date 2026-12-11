export const usernameKey = "username";
/** The emoji avatar picked on this device; absent means initials. */
export const avatarKey = "avatar-emoji";
export const soundCuesKey = "sound-cues-enabled";
export const themePreferenceKey = "theme-preference";
/** Per-tab session id for a room; `sessionStorage`, so it survives a reload. */
export const sessionIdStorageKey = (roomId: string) => `room-session:${roomId}`;
