/**
 * Portal login for the daily Faro and Always Track pull.
 *
 * The values live only in the process environment (the same place Relay reads RELAY_API_KEY).
 * This module never defaults a password, never logs a value, and never reads a file of credentials.
 * A blank or non-https base URL is a missing login: the pull does not run.
 */

export const FARO_PORTAL_LOGIN_KEYS = [
  "FARO_PORTAL_BASE_URL",
  "FARO_PORTAL_USERNAME",
  "FARO_PORTAL_PASSWORD",
] as const;

export const ALWAYSTRACK_PORTAL_LOGIN_KEYS = [
  "ALWAYSTRACK_PORTAL_BASE_URL",
  "ALWAYSTRACK_PORTAL_USERNAME",
  "ALWAYSTRACK_PORTAL_PASSWORD",
  // The live login form posts a six-digit Account (txtAccountLogin1) with the username and password.
  "ALWAYSTRACK_PORTAL_ACCOUNT",
] as const;

export type PortalLoginKey = (typeof FARO_PORTAL_LOGIN_KEYS)[number] | (typeof ALWAYSTRACK_PORTAL_LOGIN_KEYS)[number];

export type PortalLogin =
  | { configured: false; missing: string[] }
  | { configured: true; baseUrl: string; username: string; password: string; account: string | null };

function readKey(env: NodeJS.ProcessEnv, key: string): string {
  return String(env[key] ?? "").trim();
}

export function readPortalLogin(env: NodeJS.ProcessEnv, keys: readonly string[]): PortalLogin {
  const missing = keys.filter((key) => readKey(env, key) === "");
  const base = readKey(env, keys[0]!);
  if (base && !base.startsWith("https://")) missing.push(keys[0]!);
  if (missing.length) return { configured: false, missing: [...new Set(missing)] };
  return {
    configured: true,
    baseUrl: base,
    username: readKey(env, keys[1]!),
    password: readKey(env, keys[2]!),
    account: keys[3] ? readKey(env, keys[3]) : null,
  };
}
