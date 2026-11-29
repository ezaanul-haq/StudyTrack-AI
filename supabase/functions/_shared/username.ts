// Username rules shared by register-student and admin-actions.
// Student accounts have no real email: Supabase Auth still needs one internally, so we
// derive a placeholder address from the username. Nobody can receive mail at it.

export const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;

const RESERVED = new Set([
  'admin', 'administrator', 'root', 'support', 'staff', 'system', 'studytrack', 'teacher', 'moderator', 'owner', 'null', 'undefined',
]);

export function normalizeUsername(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

/** Returns an error message, or null when the username is acceptable. */
export function validateUsername(username: string): string | null {
  if (!USERNAME_RE.test(username)) {
    return 'Username must be 3-20 characters: lowercase letters, numbers, dot or underscore.';
  }
  if (RESERVED.has(username)) return 'That username is not available.';
  return null;
}

export function usernameToEmail(username: string): string {
  const domain = Deno.env.get('USERNAME_EMAIL_DOMAIN') || 'students.studytrack.invalid';
  return `${username}@${domain}`;
}
