import { isAvatarEmoji, type AvatarEmoji } from "@shared/types";
import { avatarKey } from "@/modules/constants";

/**
 * The emoji avatar picked on this device, or null for initials. Storage
 * can throw when site data is blocked, and can hold a value from an older
 * allowlist — both read as initials rather than failing the join.
 */
export function loadAvatar(): AvatarEmoji | null {
  try {
    const stored = localStorage.getItem(avatarKey);
    return isAvatarEmoji(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Remember the device's avatar; null goes back to initials. */
export function saveAvatar(avatar: AvatarEmoji | null): void {
  try {
    if (avatar) localStorage.setItem(avatarKey, avatar);
    else localStorage.removeItem(avatarKey);
  } catch {}
}
