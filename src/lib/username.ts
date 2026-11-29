// Client-side username rules (mirror of supabase/functions/_shared/username.ts).
export const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Returns an error message, or null when the username looks valid. */
export function validateUsername(username: string): string | null {
  if (!USERNAME_RE.test(username)) {
    return 'Username must be 3-20 characters: lowercase letters, numbers, dot or underscore.';
  }
  return null;
}
