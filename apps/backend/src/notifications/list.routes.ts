import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { withCurrentUser } from "../auth/db.js";
import { requireAuth } from "../auth/session-middleware.js";

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  type: z.string().trim().optional(),
  severity: z.enum(["info", "low", "medium", "high", "critical"]).optional(),
  unread_only: z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((value) => value === "true" || value === "1"),
});

function authUser(req: FastifyRequest, reply: FastifyReply) {
  if (!requireAuth(req, reply)) return null;
  return req.user;
}

export async function registerNotificationListRoutes(app: FastifyInstance) {
  app.get("/api/v1/notifications", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = authUser(req, reply);
    if (!user) return;
    const query = listQuery.safeParse(req.query ?? {});
    if (!query.success) return reply.code(400).send({ error: "validation_error", details: query.error.flatten() });

    try {
      const notifications = await withCurrentUser(user.uuid, async (client) => {
        const filters = ["user_id = $1::uuid", "dismissed_at IS NULL"];
        const values: unknown[] = [user.uuid];
        if (query.data.type) {
          values.push(query.data.type);
          filters.push(`type = $${values.length}`);
        }
        if (query.data.severity) {
          values.push(query.data.severity);
          filters.push(`severity = $${values.length}`);
        }
        if (query.data.unread_only) {
          filters.push("read_at IS NULL");
        }
        values.push(query.data.limit, query.data.offset);
        const res = await client.query(
          `SELECT id::text, type, severity, title, body, action_link, entity_type, entity_id::text,
                  source_block, read_at, dismissed_at, created_at
             FROM notifications.user_notifications
            WHERE ${filters.join(" AND ")}
            ORDER BY created_at DESC
            LIMIT $${values.length - 1}
            OFFSET $${values.length}`,
          values
        );
        return res.rows;
      });
      return reply.send({ notifications });
    } catch (error) {
      // Postgres 42P01 = "relation does not exist" — notifications schema not yet migrated on this environment.
      // Return empty list so the bell shows blank instead of an error during deployment.
      if (error instanceof Error && /relation .* does not exist/i.test(error.message)) {
        return reply.send({ notifications: [] });
      }
      // LEAD 443.219 G-ERR (audit F23a): never a 2xx from a catch — a failed read is an error, not "no notifications".
      req.log.error({ err: error }, "notifications list failed");
      return reply.code(500).send({ error: "notifications_list_failed" });
    }
  });
}
