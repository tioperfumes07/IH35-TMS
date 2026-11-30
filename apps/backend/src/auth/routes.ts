import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { generateState, generateCodeVerifier, OAuth2RequestError } from "arctic";
import { getGoogleOAuthClient } from "./lucia.js";
import { createSessionCookie, invalidateSession } from "./session-provider.js";
import { createSessionWithLastLogin } from "./session-create.js";
import { withLuciaBypass } from "./db.js";
import { oauthPkceCookieOptions, setLuciaSessionCookie, clearSessionCookieOptions } from "./session-cookie-policy.js";

const STATE_COOKIE = "ih35_oauth_state";
const VERIFIER_COOKIE = "ih35_oauth_verifier";
const COOKIE_MAX_AGE = 60 * 10;
const DEFAULT_FRONTEND_BASE_URL = "https://ih35-tms-web.onrender.com";

function allowedReturnUrls(): string[] {
  const origins =
    process.env.CORS_ALLOWED_ORIGINS ??
    "https://ih35-tms-web.onrender.com,https://ih35-tms-driver.onrender.com,https://app.ih35dispatch.com,http://localhost:5173,http://localhost:5174";
  return origins
    .split(",")
    .map((value) => value.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

type PackedState = {
  state: string;
  returnTo: string;
  /** A Google sign-in that grants a feature access to a Google account (e.g. the perfume desk reading a mailbox) — it
   *  never logs anyone in. Absent on a normal sign-in. */
  purpose?: string;
};

/**
 * Purpose-scoped Google grants (PERFUME mail engine, owner 2026-11-25 17:29 CT). The SAME registered callback
 * (OAUTH_REDIRECT_URI) serves them, so no new redirect URI has to be added in Google Cloud. The callback hands the
 * validated tokens to the purpose's handler INSTEAD of the sign-in path: no user is created, no session is set — the
 * person stays signed in as themselves, and the handler checks who they are (its own role rules) before keeping anything.
 */
export type GoogleGrantTokens = { accessToken: string; refreshToken: string | null; scopes: string[] };
export type GoogleGrantHandler = (req: FastifyRequest, reply: FastifyReply, ctx: { tokens: GoogleGrantTokens; returnTo: string }) => Promise<unknown>;
const grantHandlers = new Map<string, GoogleGrantHandler>();
export function registerGoogleGrantPurpose(purpose: string, handler: GoogleGrantHandler): void {
  if (!/^[a-z][a-z0-9_]{2,40}$/.test(purpose)) throw new Error(`invalid google grant purpose: ${purpose}`);
  grantHandlers.set(purpose, handler);
}

/** Redirect to Google for a purpose-scoped grant: offline access (a refresh token) and the consent screen every time,
 *  so Google always returns a refresh token for the account the person picks. */
export async function startGoogleGrant(reply: FastifyReply, opts: { purpose: string; scopes: string[]; returnTo?: string; loginHint?: string | null }) {
  if (!grantHandlers.has(opts.purpose)) throw new Error(`unregistered google grant purpose: ${opts.purpose}`);
  const google = getGoogleOAuthClient();
  if (!google) return reply.code(503).send({ error: "google_oauth_not_configured" });
  const state = generateState();
  const packedState = encodeOAuthState({ state, returnTo: validateReturnTo(opts.returnTo), purpose: opts.purpose });
  const codeVerifier = generateCodeVerifier();
  const url = await google.createAuthorizationURL(packedState, codeVerifier, ["openid", "email", ...opts.scopes]);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent select_account");
  if (opts.loginHint) url.searchParams.set("login_hint", opts.loginHint);
  const pkce = oauthPkceCookieOptions(COOKIE_MAX_AGE);
  reply.setCookie(STATE_COOKIE, packedState, pkce);
  reply.setCookie(VERIFIER_COOKIE, codeVerifier, pkce);
  return reply.redirect(url.toString());
}

function frontendBaseUrl(): string {
  return (process.env.FRONTEND_BASE_URL || DEFAULT_FRONTEND_BASE_URL).replace(/\/$/, "");
}

export function validateReturnTo(returnTo: string | undefined): string {
  const fallback = frontendBaseUrl();
  if (!returnTo) return fallback;
  const normalized = returnTo.trim().replace(/\/$/, "");
  if (!normalized) return fallback;
  if (!allowedReturnUrls().includes(normalized)) return fallback;
  return normalized;
}

function encodeOAuthState(payload: PackedState): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeOAuthState(encoded: string): PackedState | null {
  try {
    const decoded = Buffer.from(encoded, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as Partial<PackedState>;
    if (typeof parsed.state !== "string" || typeof parsed.returnTo !== "string") {
      return null;
    }
    return { state: parsed.state, returnTo: parsed.returnTo, ...(typeof parsed.purpose === "string" ? { purpose: parsed.purpose } : {}) };
  } catch {
    return null;
  }
}

/**
 * THE OAuth callback check (RFC 6749 §10.12 CSRF defence + PKCE), LEAD 2026-11-30. The state cookie holds the WHOLE packed
 * state this server sent to Google (random state + returnTo + purpose), HttpOnly. The callback is accepted only when the
 * `state` Google echoed back is byte-identical to that cookie (constant-time compare). Everything the callback then acts on —
 * where to send the person (returnTo) and whether this is a sign-in or a purpose grant (purpose) — is read from the
 * VERIFIED cookie value, never from the query: before this, only the random part was compared and returnTo / purpose were
 * taken from the query string unchecked. Throws OAuthCallbackRefused on any failure; the caller answers 400.
 */
export class OAuthCallbackRefused extends Error {}
export type VerifiedOAuthCallback = { code: string; codeVerifier: string; returnTo: string; purpose: string | null };
function sameSecret(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}
export function verifyOAuthCallback(query: Record<string, unknown>, cookies: Record<string, string | undefined>): VerifiedOAuthCallback {
  const code = query["code"], echoed = query["state"];
  const stored = cookies[STATE_COOKIE], codeVerifier = cookies[VERIFIER_COOKIE];
  if (typeof code !== "string" || code.length === 0) throw new OAuthCallbackRefused("missing code");
  if (typeof echoed !== "string" || typeof stored !== "string" || stored.length === 0) throw new OAuthCallbackRefused("missing state");
  if (typeof codeVerifier !== "string" || codeVerifier.length === 0) throw new OAuthCallbackRefused("missing verifier");
  if (!sameSecret(echoed, stored)) throw new OAuthCallbackRefused("state mismatch");
  const packed = decodeOAuthState(stored);
  if (!packed) throw new OAuthCallbackRefused("unreadable state");
  return { code, codeVerifier, returnTo: validateReturnTo(packed.returnTo), purpose: packed.purpose ?? null };
}

/** Exchange the verified code for Google tokens (PKCE). Only ever called with a VerifiedOAuthCallback. */
async function exchangeVerifiedCode(google: NonNullable<ReturnType<typeof getGoogleOAuthClient>>, cb: VerifiedOAuthCallback) {
  return google.validateAuthorizationCode(cb.code, cb.codeVerifier);
}

/** The sign-in tail: Google userinfo → the user → a new session cookie → home. */
async function finishGoogleSignIn(reply: FastifyReply, tokens: Awaited<ReturnType<typeof exchangeVerifiedCode>>, returnTo: string) {
  const userInfoResp = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: "Bearer " + tokens.accessToken() },
  });
  if (!userInfoResp.ok) {
    return reply.code(401).send({ error: "google_userinfo_failed" });
  }
  const userInfo = await userInfoResp.json() as Record<string, unknown>;
  const googleUserId = String(userInfo["sub"] || "");
  const email = String(userInfo["email"] || "").toLowerCase();
  if (!googleUserId || !email) {
    return reply.code(400).send({ error: "missing_userinfo_fields" });
  }
  const userUuid = await findOrCreateUser(email, googleUserId);
  const session = await createSessionWithLastLogin(userUuid, {});
  setLuciaSessionCookie(reply, createSessionCookie(session.id));
  reply.clearCookie(STATE_COOKIE, { path: "/" });
  reply.clearCookie(VERIFIER_COOKIE, { path: "/" });
  return reply.redirect(`${returnTo}/home`);
}

/** A purpose-scoped grant (startGoogleGrant): never a sign-in. Unknown purpose → refused, nothing kept. */
async function finishGoogleGrant(req: FastifyRequest, reply: FastifyReply, tokens: Awaited<ReturnType<typeof exchangeVerifiedCode>>, cb: VerifiedOAuthCallback) {
  const handler = grantHandlers.get(cb.purpose ?? "");
  reply.clearCookie(STATE_COOKIE, { path: "/" });
  reply.clearCookie(VERIFIER_COOKIE, { path: "/" });
  if (!handler) return reply.code(400).send({ error: "unknown_grant_purpose" });
  return handler(req, reply, { tokens: {
    accessToken: tokens.accessToken(),
    refreshToken: tokens.hasRefreshToken() ? tokens.refreshToken() : null,
    scopes: tokens.hasScopes() ? tokens.scopes() : [],
  }, returnTo: cb.returnTo });
}

export async function registerAuthRoutes(app: FastifyInstance) {
  app.get("/api/v1/auth/google/login", async (req, reply) => {
    try {
      const google = getGoogleOAuthClient();
      if (!google) {
        return reply.code(503).send({ error: "google_oauth_not_configured" });
      }
      const query = req.query as Record<string, string | undefined>;
      const state = generateState();
      const returnTo = validateReturnTo(query["returnTo"]);
      const packedState = encodeOAuthState({ state, returnTo });
      const codeVerifier = generateCodeVerifier();
      const url = await google.createAuthorizationURL(packedState, codeVerifier, ["openid", "email", "profile"]);
      const pkce = oauthPkceCookieOptions(COOKIE_MAX_AGE);
      reply.setCookie(STATE_COOKIE, packedState, pkce);
      reply.setCookie(VERIFIER_COOKIE, codeVerifier, pkce);
      return reply.redirect(url.toString());
    } catch (err) {
      const statusCode = typeof err === "object" && err !== null ? (err as { statusCode?: unknown }).statusCode : undefined;
      if (statusCode === 503) {
        return reply.code(503).send({
          statusCode: 503,
          error: "google_oauth_not_configured",
          message: "Google OAuth is not configured",
        });
      }
      throw err;
    }
  });

  app.get("/api/v1/auth/google/callback", async (req, reply) => {
    try {
      const google = getGoogleOAuthClient();
      if (!google) {
        return reply.code(503).send({ error: "google_oauth_not_configured" });
      }
      let cb: VerifiedOAuthCallback;
      try {
        cb = verifyOAuthCallback(req.query as Record<string, unknown>, req.cookies);
      } catch (refused) {
        if (refused instanceof OAuthCallbackRefused) return reply.code(400).send({ error: "invalid_oauth_state" });
        throw refused;
      }
      try {
        const tokens = await exchangeVerifiedCode(google, cb);
        const finish = cb.purpose === null ? () => finishGoogleSignIn(reply, tokens, cb.returnTo) : () => finishGoogleGrant(req, reply, tokens, cb);
        return await finish();
      } catch (err) {
        if (err instanceof OAuth2RequestError) {
          return reply.code(400).send({ error: "oauth_validation_failed" });
        }
        throw err;
      }
    } catch (err) {
      const statusCode = typeof err === "object" && err !== null ? (err as { statusCode?: unknown }).statusCode : undefined;
      if (statusCode === 503) {
        return reply.code(503).send({
          statusCode: 503,
          error: "google_oauth_not_configured",
          message: "Google OAuth is not configured",
        });
      }
      throw err;
    }
  });

  app.get("/api/v1/auth/me", async (req, reply) => {
    if (!req.user || !req.session) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    return {
      user: req.user,
      session: req.session,
    };
  });

  app.post("/api/v1/auth/logout", async (req, reply) => {
    const query = req.query as Record<string, string | undefined>;
    const returnTo = validateReturnTo(query["returnTo"]);
    const sessionId = req.cookies["ih35_session"];
    if (sessionId) {
      await invalidateSession(sessionId);
    }
    reply.clearCookie("ih35_session", clearSessionCookieOptions());
    const origin = String(req.headers.origin || "");
    const acceptsHtml = String(req.headers.accept || "").includes("text/html");
    const wantsRedirect = acceptsHtml || Boolean(query["returnTo"]) || origin === returnTo || query["redirect"] === "true";
    if (wantsRedirect) {
      return reply.redirect(`${returnTo}/login`);
    }
    return { ok: true };
  });
}

async function findOrCreateUser(email: string, googleUserId: string): Promise<string> {
  return withLuciaBypass(async (client) => {
    const existing = await client.query(
      "SELECT id FROM identity.users WHERE google_user_id = $1 OR email = $2 LIMIT 1",
      [googleUserId, email]
    );
    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      await client.query(
        "UPDATE identity.users SET google_user_id = $1 WHERE id = $2 AND google_user_id IS NULL",
        [googleUserId, row["id"]]
      );
      return String(row["id"]);
    }
    const inserted = await client.query(
      "INSERT INTO identity.users (email, google_user_id, role) VALUES ($1, $2, $3) RETURNING id",
      [email, googleUserId, "Driver"]
    );
    return String(inserted.rows[0]["id"]);
  });
}
