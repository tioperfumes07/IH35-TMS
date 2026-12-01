type Queryable = {
  query: <R = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: R[] }>;
};

/**
 * Is notifications.user_notifications present on this database? Asked ONCE per server process: the
 * first "yes" is kept, so the bell's list / unread-count polls pay no extra round trip after that
 * (the per-request to_regclass cost #30386 removed). A "no" is not kept — a deploy that runs the
 * migration after boot is picked up on the next poll. Only the missing-table case degrades to an empty
 * bell; any real SQL error still reaches the caller's catch (never a silent 200 with no rows).
 */
let tableSeen = false;

export async function notificationsTableReady(client: Queryable): Promise<boolean> {
  if (tableSeen) return true;
  const res = await client.query<{ ok: boolean }>(
    `SELECT to_regclass('notifications.user_notifications') IS NOT NULL AS ok`
  );
  tableSeen = Boolean(res.rows[0]?.ok);
  return tableSeen;
}

/** Tests only — forget the cached "yes" so each case starts cold. */
export function resetNotificationsTableReadyForTests(): void {
  tableSeen = false;
}
