/**
 * PERFUME — CRM tasks per company and person (L.58.5, 2026-11-29).
 * Table: perfume.company_tasks. Void-not-delete; never hard delete.
 * Columns confirmed information_schema 2026-11-29.
 */
import type pg from "pg";
import { z } from "zod";

export type CompanyTask = {
  id: string;
  company_id: string;
  person_id: string | null;
  title: string;
  due_on: string | null;
  done_at: string | null;
  assigned_to: string | null;
  note: string | null;
  created_at: string;
};

export const createTaskSchema = z.object({
  title: z.string().min(1).max(500),
  due_on: z.string().date().nullable().optional(),
  person_id: z.string().uuid().nullable().optional(),
  assigned_to: z.string().uuid().nullable().optional(),
  note: z.string().max(5000).nullable().optional(),
});

export const voidTaskSchema = z.object({ void_reason: z.string().min(1).max(500) });

export async function listCompanyTasks(c: pg.PoolClient, companyId: string): Promise<CompanyTask[]> {
  const rows = await c.query<CompanyTask>(
    `SELECT id::text, company_id::text, person_id::text, title, due_on::text, done_at::text,
            assigned_to::text, note, created_at::text
       FROM perfume.company_tasks
      WHERE company_id = $1::uuid AND voided_at IS NULL
      ORDER BY done_at NULLS FIRST, due_on NULLS LAST, created_at`,
    [companyId]);
  return rows.rows;
}

export async function myOpenTasks(c: pg.PoolClient, assignedTo: string): Promise<(CompanyTask & { company_name: string })[]> {
  const rows = await c.query<CompanyTask & { company_name: string }>(
    `SELECT t.id::text, t.company_id::text, t.person_id::text, t.title, t.due_on::text, t.done_at::text,
            t.assigned_to::text, t.note, t.created_at::text, co.name AS company_name
       FROM perfume.company_tasks t
       JOIN perfume.contact_companies co ON co.id = t.company_id
      WHERE t.assigned_to = $1::uuid AND t.voided_at IS NULL AND t.done_at IS NULL
      ORDER BY t.due_on NULLS LAST, t.created_at`,
    [assignedTo]);
  return rows.rows;
}

export async function createTask(
  c: pg.PoolClient,
  uid: string,
  companyId: string,
  data: z.infer<typeof createTaskSchema>,
): Promise<{ id: string }> {
  const r = await c.query<{ id: string }>(
    `INSERT INTO perfume.company_tasks (company_id, person_id, title, due_on, assigned_to, note, created_by)
     VALUES ($1::uuid, $2::uuid, $3, $4::date, $5::uuid, $6, $7::uuid)
     RETURNING id::text`,
    [companyId, data.person_id ?? null, data.title, data.due_on ?? null, data.assigned_to ?? uid, data.note ?? null, uid]);
  return { id: r.rows[0]!.id };
}

export async function completeTask(c: pg.PoolClient, uid: string, taskId: string): Promise<{ updated: number }> {
  const r = await c.query(
    `UPDATE perfume.company_tasks
        SET done_at = now(), done_by = $2::uuid, updated_at = now(), updated_by = $2::uuid
      WHERE id = $1::uuid AND voided_at IS NULL AND done_at IS NULL`,
    [taskId, uid]);
  return { updated: r.rowCount ?? 0 };
}

export async function reopenTask(c: pg.PoolClient, uid: string, taskId: string): Promise<{ updated: number }> {
  const r = await c.query(
    `UPDATE perfume.company_tasks
        SET done_at = NULL, done_by = NULL, updated_at = now(), updated_by = $2::uuid
      WHERE id = $1::uuid AND voided_at IS NULL`,
    [taskId, uid]);
  return { updated: r.rowCount ?? 0 };
}

export async function voidTask(c: pg.PoolClient, uid: string, taskId: string, voidReason: string): Promise<{ updated: number }> {
  const r = await c.query(
    `UPDATE perfume.company_tasks
        SET voided_at = now(), voided_by = $2::uuid, void_reason = $3, updated_at = now(), updated_by = $2::uuid
      WHERE id = $1::uuid AND voided_at IS NULL`,
    [taskId, uid, voidReason]);
  return { updated: r.rowCount ?? 0 };
}
