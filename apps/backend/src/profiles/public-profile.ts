export const MAX_PUBLIC_USERNAME_LENGTH = 64;
export const MAX_PROFILE_IMAGE_URL_LENGTH = 2048;
export const MAX_PUBLIC_DISPLAY_NAME_LENGTH = 80;

export function isPublicUsername(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= MAX_PUBLIC_USERNAME_LENGTH
    && /^[A-Za-z0-9._-]+$/.test(value)
    && /[A-Za-z0-9]/.test(value);
}

export function isProfileImageUrl(value: unknown): value is string {
  if (
    typeof value !== 'string'
    || value.length > MAX_PROFILE_IMAGE_URL_LENGTH
    || !/^https?:\/\/[^/]/i.test(value)
    || /[\s\u0000-\u001f\u007f\\]/.test(value)
    || /[%](?![0-9a-f]{2})/i.test(value)
    || /[?#]/.test(value)
  ) {
    return false;
  }

  try {
    const url = new URL(value);
    return Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function publicProfile(
  username: string,
  profile?: { publicDisplayName?: string; imageUrl?: string } | null,
) {
  const name = profile?.publicDisplayName;
  const displayName = typeof name === 'string' && name.trim()
    && name.length <= MAX_PUBLIC_DISPLAY_NAME_LENGTH && !/[\u0000-\u001f\u007f]/.test(name)
    ? name
    : undefined;
  const imageUrl = profile?.imageUrl;

  return {
    username,
    ...(displayName ? { displayName } : {}),
    ...(isProfileImageUrl(imageUrl) ? { imageUrl } : {}),
  };
}
