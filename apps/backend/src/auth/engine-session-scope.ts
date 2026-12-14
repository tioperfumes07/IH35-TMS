/**
 * ROUND 152.3 — what a research-engine session may call. The perfume research engine has a login of its own (role
 * ResearchEngine); session-middleware.ts refuses that session on every path this function does not allow, before any route runs.
 * Pure: no imports, so it is tested without the session store.
 */
export const RESEARCH_ENGINE_ROLE = "ResearchEngine";

/** The only paths a research-engine session may call: its two ledger inserts, its own routes, "who am I" and logout. */
export function engineSessionMayCall(url: string): boolean {
  const path = url.split("?")[0] ?? "";
  return path === "/api/v1/perfume/research/candidates" || path === "/api/v1/perfume/research/attempts"
    || path.startsWith("/api/v1/perfume/research/engine/") || path === "/api/v1/auth/me" || path === "/api/v1/auth/logout";
}
