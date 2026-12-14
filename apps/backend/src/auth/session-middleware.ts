import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { validateSession, createSessionCookie } from "./session-provider.js";
import { clearSessionCookieOptions, setLuciaSessionCookie } from "./session-cookie-policy.js";
import { RESEARCH_ENGINE_ROLE, engineSessionMayCall } from "./engine-session-scope.js";

declare module "fastify" {
  interface FastifyRequest {
    user: { uuid: string; email: string | null; role: string } | null;
    session: { id: string } | null;
  }
}

export async function registerSessionMiddleware(app: FastifyInstance) {
  // Boot assertion: refuse to start if the test auth bypass is enabled in production.
  if (process.env.IH35_TEST_AUTH_BYPASS === "1" && process.env.NODE_ENV === "production") {
    throw new Error(
      "FATAL: IH35_TEST_AUTH_BYPASS=1 is set in a production runtime (NODE_ENV=production). " +
      "This would allow unauthenticated request spoofing. Refusing to start."
    );
  }

  app.decorateRequest("user", null);
  app.decorateRequest("session", null);

  app.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
    const url = req.raw.url ?? "";
    if (url.startsWith("/api/v1/healthz")) {
      return;
    }

    // CI/Vitest integration only — never enable IH35_TEST_AUTH_BYPASS in production runtimes.
    // Hard gate: if NODE_ENV is "production", the bypass is dead regardless of the env var.
    if (process.env.IH35_TEST_AUTH_BYPASS === "1" && process.env.NODE_ENV !== "production") {
      const raw = req.headers["x-test-auth"];
      if (typeof raw === "string" && raw.trim().length > 0) {
        try {
          const decoded = Buffer.from(raw, "base64url").toString("utf8");
          const parsed = JSON.parse(decoded) as { id?: unknown; role?: unknown; email?: unknown };
          const id = typeof parsed.id === "string" ? parsed.id : "";
          const role = typeof parsed.role === "string" ? parsed.role : "Owner";
          const email = typeof parsed.email === "string" ? parsed.email : null;
          if (/^[0-9a-f-]{36}$/i.test(id)) {
            req.user = { uuid: id, email, role };
            req.session = { id: "test-session" };
            return;
          }
        } catch {
          // fall through to normal cookie auth
        }
      }
    }

    const sessionId = req.cookies["ih35_session"];
    if (!sessionId) {
      req.user = null;
      req.session = null;
      return;
    }
    const result = await validateSession(sessionId);
    if (result.session && result.session.fresh) {
      const fresh = createSessionCookie(result.session.id);
      setLuciaSessionCookie(reply, fresh);
    }
    if (!result.session) {
      reply.clearCookie("ih35_session", clearSessionCookieOptions());
      req.user = null;
      req.session = null;
      return;
    }
    if (result.user) {
      // Phase 1 identity RLS uses this UUID as the request auth context source.
      req.user = {
        uuid: String(result.user.id),
        email: ((result.user as unknown as Record<string, unknown>)["email"] as string | null) ?? null,
        role: String((result.user as unknown as Record<string, unknown>)["role"] || ""),
      };
    }
    req.session = { id: result.session.id };
    // ROUND 152.3: the perfume research engine has a login of its own (role ResearchEngine). That session is good for its own
    // research routes and for the auth routes, and for nothing else in the app — refused here, before any route runs.
    if (req.user?.role === RESEARCH_ENGINE_ROLE && !engineSessionMayCall(url)) {
      return reply.code(403).send({ error: "engine_session_research_routes_only" });
    }
  });
}

export function requireAuth(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!req.user || !req.session) {
    reply.code(401).send({ error: "unauthorized" });
    return false;
  }
  return true;
}
