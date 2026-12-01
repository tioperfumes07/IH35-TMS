import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { withCurrentUser } from "../auth/db.js";
import { requireAuth } from "../auth/session-middleware.js";

function authUser(req: FastifyRequest, reply: FastifyReply) {
  if (!requireAuth(req, reply)) return null;
  return req.user;
}

export async function registerNotificationUnreadCountRoutes(app: FastifyInstance) {
  app.get("/api/v1/notifications/unread-count", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = authUser(req, reply);
    if (!user) return;

    try {
      const count = await withCurrentUser(user.uuid, async (client) => {
        const res = await client.query<{ count: string }>(
          `
            SELECT COUNT(*)::text AS count
            FROM notifications.user_notifications
            WHERE user_id = $1::uuid
              AND read_at IS NULL
              AND dismissed_at IS NULL
          `,
          [user.uuid]
        );
        return Number(res.rows[0]?.count ?? 0);
      });
      return reply.send({ unread_count: count });
    } catch (error) {
      // Postgres 42P01 = "relation does not exist" — notifications schema not yet migrated on this environment: no bell count yet.
      if (error instanceof Error && /relation .* does not exist/i.test(error.message)) {
        return reply.send({ unread_count: 0 });
      }
      // Same rule as the list route (LEAD 443.219 G-ERR): a failed read is an error, never a 2xx "0 unread" that hides it.
      req.log.error({ err: error }, "notifications unread-count failed");
      return reply.code(500).send({ error: "notifications_unread_count_failed" });
    }
  });
}
