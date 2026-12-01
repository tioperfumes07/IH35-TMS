import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerNotificationUnreadCountRoutes } from "./unread-count.routes.js";
import { resetNotificationsTableReadyForTests } from "./table-ready.js";

const mockQuery = vi.fn();

vi.mock("../auth/db.js", () => ({
  withCurrentUser: async (_userId: string, fn: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    fn({ query: mockQuery }),
}));

const mockRequireAuth = vi.fn(() => true);

vi.mock("../auth/session-middleware.js", () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}));

describe("notification unread-count routes (AUDIT-FIX-9)", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    mockQuery.mockReset();
    resetNotificationsTableReadyForTests();
    mockRequireAuth.mockReset();
    mockRequireAuth.mockReturnValue(true);
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("to_regclass") ? { rows: [{ ok: true }] } : { rows: [{ count: "3" }] }));

    app = Fastify({ logger: false });
    app.decorateRequest("user", null);
    app.addHook("preHandler", async (req) => {
      req.user = {
        uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        role: "Manager",
        email: "office@ih35.local",
      };
    });
    await registerNotificationUnreadCountRoutes(app);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns unread count with 200", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/notifications/unread-count" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ unread_count: 3 });
  });

  it("degrades to zero when notifications schema is missing", async () => {
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("to_regclass") ? { rows: [{ ok: false }] } : { rows: [] }));

    const res = await app.inject({ method: "GET", url: "/api/v1/notifications/unread-count" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ unread_count: 0 });
  });

  it("asks to_regclass once per process across polls", async () => {
    await app.inject({ method: "GET", url: "/api/v1/notifications/unread-count" });
    await app.inject({ method: "GET", url: "/api/v1/notifications/unread-count" });
    expect(mockQuery.mock.calls.filter(([sql]) => String(sql).includes("to_regclass"))).toHaveLength(1);
  });

  it("any SQL failure after the check is a 500, never a silent 0 — even 'relation does not exist'", async () => {
    for (const msg of ["connection terminated unexpectedly", "relation notifications.user_notifications does not exist"]) {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("to_regclass")) return { rows: [{ ok: true }] };
        throw new Error(msg);
      });
      const res = await app.inject({ method: "GET", url: "/api/v1/notifications/unread-count" });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: "notifications_unread_count_failed" });
    }
  });
});
