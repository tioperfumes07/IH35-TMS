/**
 * POST /api/v1/integrations/faro-awt-daily/run
 *
 * The same run the 07:00 Chicago cron calls. Any authenticated company user can start it.
 * It is not tied to one seat. USMCA only. A missing portal login is in the JSON; no money is written.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { currentAuthUser, validationError } from "../../accounting/shared.js";
import { USMCA_COMPANY_ID } from "./run.js";
import { runFaroAwtDailyPullTick } from "./cron.js";

export const FARO_AWT_DAILY_PULL_ROUTE = "/api/v1/integrations/faro-awt-daily/run";

const body = z.object({
  operating_company_id: z.string().uuid(),
}).strict();

export async function registerFaroAwtDailyPullRoutes(app: FastifyInstance): Promise<void> {
  app.post(FARO_AWT_DAILY_PULL_ROUTE, async (req, reply) => {
    const user = currentAuthUser(req, reply);
    if (!user) return;
    const parsed = body.safeParse(req.body ?? {});
    if (!parsed.success) return validationError(reply, parsed.error);
    if (parsed.data.operating_company_id !== USMCA_COMPANY_ID) {
      return reply.code(422).send({ error: "faro_awt_daily_pull_usmca_only" });
    }
    const result = await runFaroAwtDailyPullTick(app);
    return result;
  });
}
