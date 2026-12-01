import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerNotificationListRoutes } from "./list.routes.js";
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

describe("notification list routes (AUDIT-FIX-9)", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    mockQuery.mockReset();
    resetNotificationsTableReadyForTests();
    mockRequireAuth.mockReset();
    mockRequireAuth.mockReturnValue(true);
    mockQuery.mockImplementation(async (sql: string) => sql.includes("to_regclass") ? { rows: [{ ok: true }] } : ({
      rows: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          type: "system",
          severity: "info",
          title: "Test",
          body: null,
          action_link: null,
          entity_type: null,
          entity_id: null,
          source_block: null,
          read_at: null,
          dismissed_at: null,
          created_at: "2026-06-04T12:00:00.000Z",
        },
      ],
    }));

    app = Fastify({ logger: false });
    app.decorateRequest("user", null);
    app.addHook("preHandler", async (req) => {
      req.user = {
        uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        role: "Manager",
        email: "office@ih35.local",
      };
    });
    await registerNotificationListRoutes(app);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns notifications list with 200", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/notifications?limit=20" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { notifications: unknown[] };
    expect(body.notifications).toHaveLength(1);
  });

  it("degrades to empty list when the notifications table does not exist (to_regclass false)", async () => {
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("to_regclass") ? { rows: [{ ok: false }] } : { rows: [] }));
    const res = await app.inject({ method: "GET", url: "/api/v1/notifications?limit=20" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ notifications: [] });
  });

  it("asks to_regclass once per process — the second poll goes straight to the list query", async () => {
    await app.inject({ method: "GET", url: "/api/v1/notifications?limit=20" });
    await app.inject({ method: "GET", url: "/api/v1/notifications?limit=20" });
    const checks = mockQuery.mock.calls.filter(([sql]) => String(sql).includes("to_regclass"));
    expect(checks).toHaveLength(1);
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it("a 'relation does not exist' error after the check is a 500, never 200 { notifications: [] }", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("to_regclass")) return { rows: [{ ok: true }] };
      throw new Error("relation notifications.user_notifications does not exist");
    });
    const res = await app.inject({ method: "GET", url: "/api/v1/notifications?limit=20" });
    expect(res.statusCode).toBe(500);
  });

  it("LEAD 443.219 G-ERR — an SQL error is a 500, never 200 { notifications: [] }", async () => {
    mockQuery.mockRejectedValue(new Error("canceling statement due to statement timeout"));
    const res = await app.inject({ method: "GET", url: "/api/v1/notifications?limit=20" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "notifications_list_failed" });
  });
});
