import crypto from "node:crypto";
import {
  applyContractLinkage,
  mergeLinks,
  signerLinks,
  syncContractInstanceLinkage,
  syncAllContractInstanceLinkageForCompany,
  listContractLinkageOrphans,
  listMatterLinkageOrphans,
} from "./contract-linkage.service.js";
import { z } from "zod";
import { enqueueOutboxEvent } from "../outbox/enqueue-outbox-event.js";
import { withLuciaBypass } from "../auth/db.js";
import { renderSignedContractPdf } from "./pdf-renderer.service.js";
import { getR2BucketName } from "../storage/r2-client.js";
import { fileContractPdfBestEffort } from "./contract-document.service.js";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { validateFilledVariablesAgainstSchema } from "./templates.service.js";
import { applySignedOperationalLinks } from "./signed-links.service.js";
import { applySignedFinanceHandoff } from "./signed-finance-handoff.service.js";
import { logSafe } from "../lib/log-safe.js";

type QueryableClient = {
  query: <T = Record<string, unknown>>(query: string, values?: unknown[]) => Promise<{ rows: T[] }>;
};

const contractCreateSchema = z.object({
  template_id: z.string().uuid().optional(),
  template_code: z.string().trim().min(2).max(120).optional(),
  signer_type: z.enum(["driver", "employee", "customer", "vendor", "company", "other"]),
  signer_entity_id: z.string().uuid().optional(),
  signer_name: z.string().trim().min(2).max(200),
  signer_email: z.string().trim().email().optional(),
  signer_phone: z.string().trim().regex(/^\+\d{10,15}$/).optional(),
  language: z.enum(["en", "es", "bilingual"]),
  filled_variables: z.record(z.string(), z.unknown()).default({}),
  // ROUND 316 (§10-B): what this contract binds — real FKs + link rows (units / trailers / invoices / bills many).
  links: z
    .object({
      customer_id: z.string().uuid().nullable().optional(),
      vendor_id: z.string().uuid().nullable().optional(),
      driver_id: z.string().uuid().nullable().optional(),
      unit_ids: z.array(z.string().uuid()).max(200).optional(),
      equipment_ids: z.array(z.string().uuid()).max(500).optional(),
      load_id: z.string().uuid().nullable().optional(),
      lease_contract_id: z.string().uuid().nullable().optional(),
      invoice_ids: z.array(z.string().uuid()).max(200).optional(),
      bill_ids: z.array(z.string().uuid()).max(200).optional(),
      counterparty_company_id: z.string().uuid().nullable().optional(),
    })
    .optional(),
});

const tokenSendSchema = z.object({
  verification_channel: z.enum(["none", "sms", "email"]),
  delivery_channel: z.enum(["email", "sms", "whatsapp"]).default("email"),
  expires_in_hours: z.number().int().min(1).max(168).default(48),
  custom_message: z.string().trim().max(1200).optional(),
});

const signatureCompleteSchema = z.object({
  signed_by_name: z.string().trim().min(2).max(200),
  typed_signature: z.string().trim().min(2).max(200),
  drawn_signature_svg: z.string().trim().min(10).max(200_000),
  signer_language: z.enum(["en", "es", "bilingual"]),
  accepted_terms: z.literal(true),
  verification_code: z.string().regex(/^\d{6}$/).optional(),
});

const verifyStartSchema = z.object({
  channel: z.enum(["email", "sms"]).optional(),
});

const verifyConfirmSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

type AuditMeta = {
  actorUserId?: string | null;
  actorName?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
};

let r2ClientInstance: S3Client | null | undefined;

function getR2Client(): S3Client | null {
  if (r2ClientInstance !== undefined) {
    return r2ClientInstance;
  }
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey) {
    r2ClientInstance = null;
    return r2ClientInstance;
  }
  r2ClientInstance = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
  return r2ClientInstance;
}

function normalizeTokenForHash(rawToken: string) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function normalizeCodeForHash(code: string) {
  return crypto.createHash("sha256").update(code).digest("hex");
}

function randomSixDigitCode() {
  return String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
}

function normalizeTemplateCode(code: string) {
  return code.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_");
}

async function appendContractAuditLog(
  client: QueryableClient,
  args: {
    operatingCompanyId: string;
    contractTemplateId?: string | null;
    contractInstanceId?: string | null;
    eventType: string;
    eventPayload?: Record<string, unknown>;
  } & AuditMeta
) {
  await client.query(
    `
      INSERT INTO legal.contract_audit_log (
        operating_company_id,
        contract_template_id,
        contract_instance_id,
        event_type,
        event_payload,
        actor_user_id,
        actor_name,
        ip_address,
        user_agent
      )
      VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
    `,
    [
      args.operatingCompanyId,
      args.contractTemplateId ?? null,
      args.contractInstanceId ?? null,
      args.eventType,
      JSON.stringify(args.eventPayload ?? {}),
      args.actorUserId ?? null,
      args.actorName ?? null,
      args.ipAddress ?? null,
      args.userAgent ?? null,
    ]
  );
}

async function setOperatingCompany(client: QueryableClient, operatingCompanyId: string) {
  await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [operatingCompanyId]);
}

function resolveSignerUrl(rawToken: string) {
  const base = (process.env.SIGNER_APP_BASE_URL || process.env.FRONTEND_BASE_URL || "https://ih35-tms-web.onrender.com").replace(/\/$/, "");
  return `${base}/sign/${rawToken}`;
}

const CONTRACT_INSTANCE_STATUS_VALUES = [
  "draft",
  "sent",
  "viewed",
  "signed_electronically",
  "voided",
  "expired",
] as const;

/** Comma-union status filter for listContractInstances (Codex batch67 sibling). */
export function parseContractInstanceStatusFilter(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  const allow = new Set<string>(CONTRACT_INSTANCE_STATUS_VALUES);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const token of raw.split(",")) {
    const v = token.trim();
    if (!v || !allow.has(v) || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

export async function listContractInstances(
  client: QueryableClient,
  args: { operatingCompanyId: string; status?: string; search?: string; signerType?: string; signerEntityId?: string }
) {
  const values: unknown[] = [args.operatingCompanyId];
  const where: string[] = ["ci.operating_company_id = $1::uuid"];
  // Codex batch67 sibling — multi-status must filter BEFORE LIMIT 300 (comma-union).
  const statusUnion = parseContractInstanceStatusFilter(args.status);
  if (statusUnion.length === 1) {
    values.push(statusUnion[0]);
    where.push(`ci.status = $${values.length}::legal.contract_instance_status`);
  } else if (statusUnion.length > 1) {
    values.push(statusUnion);
    where.push(`ci.status = ANY($${values.length}::legal.contract_instance_status[])`);
  }
  if (args.search) {
    values.push(`%${args.search.trim()}%`);
    where.push(`(ci.signer_name ILIKE $${values.length} OR ci.template_code ILIKE $${values.length})`);
  }
  if (args.signerType) {
    values.push(args.signerType);
    where.push(`ci.signer_type = $${values.length}`);
  }
  if (args.signerEntityId) {
    values.push(args.signerEntityId);
    where.push(`ci.signer_entity_id = $${values.length}::uuid`);
  }
  const res = await client.query(
    `
      SELECT
        ci.id,
        ci.template_id,
        ci.template_code,
        ci.template_version,
        ci.signer_type,
        ci.signer_entity_id,
        ci.signer_name,
        ci.signer_email,
        ci.signer_phone,
        ci.language,
        ci.status,
        ci.sent_at,
        ci.viewed_at,
        ci.signed_at,
        ci.voided_at,
        ci.created_at,
        ci.updated_at,
        ci.pdf_file_id,
        ct.category,
        ct.display_name_en,
        ct.display_name_es
      FROM legal.contract_instances ci
      LEFT JOIN legal.contract_templates ct
        ON ct.id = ci.template_id
      WHERE ${where.join(" AND ")}
      ORDER BY ci.created_at DESC
      LIMIT 300
    `,
    values
  );
  return res.rows;
}

export async function createContractInstance(
  client: QueryableClient,
  args: {
    operatingCompanyId: string;
    actorUserId: string;
    actorName?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    payload: z.infer<typeof contractCreateSchema>;
  }
) {
  const input = contractCreateSchema.parse(args.payload);
  const templateSelectorById = input.template_id ? `AND t.id = $2` : "";
  const templateSelectorByCode = !input.template_id && input.template_code ? `AND t.template_code = $2` : "";
  const selectorValue = input.template_id ?? normalizeTemplateCode(String(input.template_code ?? ""));
  const templateRes = await client.query(
    `
      SELECT
        t.id,
        t.template_code,
        t.version,
        t.variable_schema,
        t.content_html_en,
        t.content_html_es
      FROM legal.contract_templates t
      WHERE t.operating_company_id = $1::uuid
        ${templateSelectorById}
        ${templateSelectorByCode}
        AND t.status = 'active'
      ORDER BY t.version DESC
      LIMIT 1
    `,
    [args.operatingCompanyId, selectorValue]
  );
  const template = templateRes.rows[0] ?? null;
  if (!template) throw new Error("legal_active_template_required");

  const validation = validateFilledVariablesAgainstSchema(template.variable_schema, input.filled_variables);
  if (!validation.ok) {
    const err = new Error("legal_missing_required_variables");
    (err as Error & { details?: unknown }).details = validation.missing_required;
    throw err;
  }

  if (input.signer_type === "vendor") {
    if (!input.signer_entity_id) throw new Error("legal_signer_entity_required");
    const signerRes = await client.query(
      `SELECT 1
         FROM mdata.vendors
        WHERE id = $1::uuid
          AND operating_company_id = $2::uuid
          AND deactivated_at IS NULL
        LIMIT 1`,
      [input.signer_entity_id, args.operatingCompanyId]
    );
    if (!signerRes.rows[0]) throw new Error("legal_signer_entity_not_found");
  }
  if (input.signer_type === "customer") {
    if (!input.signer_entity_id) throw new Error("legal_signer_entity_required");
    const signerRes = await client.query(
      `SELECT 1
         FROM mdata.customers
        WHERE id = $1::uuid
          AND operating_company_id = $2::uuid
          AND deactivated_at IS NULL
        LIMIT 1`,
      [input.signer_entity_id, args.operatingCompanyId]
    );
    if (!signerRes.rows[0]) throw new Error("legal_signer_entity_not_found");
  }

  const insertRes = await client.query(
    `
      INSERT INTO legal.contract_instances (
        operating_company_id,
        template_id,
        template_code,
        template_version,
        signer_type,
        signer_entity_id,
        signer_name,
        signer_email,
        signer_phone,
        language,
        filled_variables,
        status,
        created_by_user_id,
        updated_by_user_id
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,'draft',$12,$12
      )
      RETURNING *
    `,
    [
      args.operatingCompanyId,
      template.id,
      template.template_code,
      template.version,
      input.signer_type,
      input.signer_entity_id ?? null,
      input.signer_name,
      input.signer_email ?? null,
      input.signer_phone ?? null,
      input.language,
      JSON.stringify(input.filled_variables),
      args.actorUserId,
    ]
  );
  const instance = insertRes.rows[0];
  // ROUND 316 (§10-B): the signer's own FK + everything the contract binds, entity-scoped, both ways.
  const linkage = await applyContractLinkage(client as never, {
    operatingCompanyId: args.operatingCompanyId,
    contractInstanceId: String(instance.id),
    actorUserId: args.actorUserId,
    links: mergeLinks(signerLinks(input.signer_type, input.signer_entity_id), input.links ?? {}),
  });
  await appendContractAuditLog(client, {
    operatingCompanyId: args.operatingCompanyId,
    contractTemplateId: String(template.id),
    contractInstanceId: String(instance.id),
    eventType: "contract_instance_created",
    eventPayload: {
      template_code: template.template_code,
      template_version: template.version,
      signer_type: input.signer_type,
      signer_name: input.signer_name,
      links_written: linkage.linked,
    },
    actorUserId: args.actorUserId,
    actorName: args.actorName,
    ipAddress: args.ipAddress,
    userAgent: args.userAgent,
  });
  // ROUND 435 — filed at creation: a draft PDF in docs.files, linked both ways and at its hubs. Best-effort: a render
  // failure is audited and the contract files itself the first time it is opened, but the contract is never lost.
  const filed = await fileContractPdfBestEffort(client as never, {
    operatingCompanyId: args.operatingCompanyId,
    contractInstanceId: String(instance.id),
    actorUserId: args.actorUserId,
    stage: "draft",
  });
  return { ...instance, pdf_file_id: filed.fileId };
}

export async function sendContractSigningLink(
  client: QueryableClient,
  args: {
    operatingCompanyId: string;
    actorUserId: string;
    actorName?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    contractInstanceId: string;
    payload: z.infer<typeof tokenSendSchema>;
  }
) {
  const input = tokenSendSchema.parse(args.payload);
  const instanceRes = await client.query(
    `
      SELECT *
      FROM legal.contract_instances
      WHERE operating_company_id = $1::uuid
        AND id = $2
      LIMIT 1
    `,
    [args.operatingCompanyId, args.contractInstanceId]
  );
  const instance = instanceRes.rows[0] ?? null;
  if (!instance) throw new Error("legal_contract_instance_not_found");
  if (!["draft", "sent", "viewed"].includes(String(instance.status))) {
    throw new Error("legal_contract_send_invalid_status");
  }

  // Attorney-review gate: template must have been attorney-approved before any external send.
  const templateRes = await client.query(
    `SELECT attorney_approved_at FROM legal.contract_templates WHERE id = $1 LIMIT 1`,
    [instance.template_id],
  );
  if (!templateRes.rows[0]?.attorney_approved_at) {
    throw new Error("legal_attorney_review_required");
  }

  const rawToken = crypto.randomBytes(24).toString("hex");
  const tokenHash = normalizeTokenForHash(rawToken);
  const expiresAtSql = `now() + ($3::text || ' hours')::interval`;
  const verificationTarget =
    input.verification_channel === "email"
      ? String(instance.signer_email ?? "")
      : input.verification_channel === "sms"
      ? String(instance.signer_phone ?? "")
      : null;

  if (input.verification_channel === "email" && !instance.signer_email) {
    throw new Error("legal_signer_email_required");
  }
  if (input.verification_channel === "sms" && !instance.signer_phone) {
    throw new Error("legal_signer_phone_required");
  }

  await client.query(
    `
      INSERT INTO legal.contract_signing_tokens (
        operating_company_id,
        contract_instance_id,
        token_hash,
        expires_at,
        verification_channel,
        verification_target,
        created_by_user_id
      )
      VALUES (
        $1,$2,$4,${expiresAtSql},$5,$6,$7
      )
    `,
    [args.operatingCompanyId, args.contractInstanceId, input.expires_in_hours, tokenHash, input.verification_channel, verificationTarget, args.actorUserId]
  );

  const signerUrl = resolveSignerUrl(rawToken);
  const message =
    input.custom_message && input.custom_message.length > 0
      ? `${input.custom_message}\n\nSign here: ${signerUrl}`
      : `IH 35 legal contract ready for signature.\n\nSign here: ${signerUrl}`;

  if (input.delivery_channel === "email") {
    if (!instance.signer_email) throw new Error("legal_signer_email_required");
    await enqueueOutboxEvent(
      client,
      "legal.contract.sign_email",
      { aggregate_type: "legal.contract_instances", aggregate_id: args.contractInstanceId },
      {
        operating_company_id: args.operatingCompanyId,
        to: String(instance.signer_email),
        signer_name: String(instance.signer_name),
        signer_url: signerUrl,
        actor_user_id: args.actorUserId,
      }
    );
  } else {
    if (!instance.signer_phone) throw new Error("legal_signer_phone_required");
    const eventType = input.delivery_channel === "whatsapp" ? "twilio.whatsapp.send" : "twilio.sms.send";
    await enqueueOutboxEvent(
      client,
      eventType,
      { aggregate_type: "legal.contract_instances", aggregate_id: args.contractInstanceId },
      {
        operating_company_id: args.operatingCompanyId,
        to: String(instance.signer_phone),
        body: message,
        source: "legal.contract.send_link",
      }
    );
  }

  const status = String(instance.status) === "draft" ? "sent" : String(instance.status);
  await client.query(
    `
      UPDATE legal.contract_instances
      SET status = $3::legal.contract_instance_status,
          sent_at = COALESCE(sent_at, now()),
          updated_by_user_id = $4
      WHERE operating_company_id = $1::uuid
        AND id = $2
    `,
    [args.operatingCompanyId, args.contractInstanceId, status, args.actorUserId]
  );

  await appendContractAuditLog(client, {
    operatingCompanyId: args.operatingCompanyId,
    contractInstanceId: args.contractInstanceId,
    contractTemplateId: String(instance.template_id),
    eventType: "contract_sign_link_sent",
    eventPayload: {
      delivery_channel: input.delivery_channel,
      verification_channel: input.verification_channel,
      expires_in_hours: input.expires_in_hours,
    },
    actorUserId: args.actorUserId,
    actorName: args.actorName,
    ipAddress: args.ipAddress,
    userAgent: args.userAgent,
  });

  return { ok: true, signer_url: signerUrl };
}

async function withValidToken<T>(rawToken: string, fn: (client: QueryableClient, token: Record<string, unknown>) => Promise<T>) {
  const tokenHash = normalizeTokenForHash(rawToken);
  return withLuciaBypass(async (client) => {
    const tokenRes = await client.query(
      `
        SELECT
          t.*,
          ci.template_id,
          ci.template_code,
          ci.template_version,
          ci.signer_name,
          ci.signer_email,
          ci.signer_phone,
          ci.language,
          ci.filled_variables,
          ci.status AS contract_status,
          ci.operating_company_id,
          ci.created_by_user_id,
          ct.display_name_en,
          ct.display_name_es,
          ct.content_html_en,
          ct.content_html_es
        FROM legal.contract_signing_tokens t
        JOIN legal.contract_instances ci
          ON ci.id = t.contract_instance_id
         AND ci.operating_company_id = t.operating_company_id
        JOIN legal.contract_templates ct
          ON ct.id = ci.template_id
         AND ct.operating_company_id = ci.operating_company_id
        WHERE t.token_hash = $1
          AND t.consumed_at IS NULL
          AND t.expires_at > now()
        ORDER BY t.created_at DESC
        LIMIT 1
      `,
      [tokenHash]
    );
    const token = tokenRes.rows[0] ?? null;
    if (!token) throw new Error("legal_sign_token_invalid_or_expired");
    await setOperatingCompany(client, String(token.operating_company_id));
    return fn(client, token);
  });
}

export async function getPublicSigningDetails(
  rawToken: string,
  auditMeta: Pick<AuditMeta, "ipAddress" | "userAgent">
) {
  try {
    return await withValidToken(rawToken, async (client, token) => {
      const existingStatus = String(token.contract_status);
      if (existingStatus === "sent") {
        await client.query(
          `
            UPDATE legal.contract_instances
            SET status = 'viewed',
                viewed_at = COALESCE(viewed_at, now())
            WHERE id = $1
              AND operating_company_id = $2::uuid
          `,
          [token.contract_instance_id, token.operating_company_id]
        );
      }
      await appendContractAuditLog(client, {
        operatingCompanyId: String(token.operating_company_id),
        contractTemplateId: String(token.template_id),
        contractInstanceId: String(token.contract_instance_id),
        eventType: "contract_sign_page_viewed",
        eventPayload: {
          verification_channel: token.verification_channel,
        },
        ipAddress: auditMeta.ipAddress ?? null,
        userAgent: auditMeta.userAgent ?? null,
      });

      return {
        contract_instance_id: token.contract_instance_id,
        template_code: token.template_code,
        template_version: token.template_version,
        display_name_en: token.display_name_en,
        display_name_es: token.display_name_es,
        signer_name: token.signer_name,
        language: token.language,
        verification_channel: token.verification_channel,
        expires_at: token.expires_at,
        content_html_en: token.content_html_en,
        content_html_es: token.content_html_es,
        filled_variables: token.filled_variables,
        requires_code: String(token.verification_channel) !== "none",
      };
    });
  } catch (error) {
    if (String((error as Error).message) === "legal_sign_token_invalid_or_expired") return null;
    throw error;
  }
}

export async function startPublicSigningVerification(
  rawToken: string,
  payload: z.infer<typeof verifyStartSchema>,
  auditMeta: Pick<AuditMeta, "ipAddress" | "userAgent">
) {
  const input = verifyStartSchema.parse(payload);
  return withValidToken(rawToken, async (client, token) => {
    const verificationChannel = String(token.verification_channel);
    if (verificationChannel === "none") {
      return { ok: true, message: "verification_not_required" };
    }

    const code = randomSixDigitCode();
    const codeHash = normalizeCodeForHash(code);
    await client.query(
      `
        UPDATE legal.contract_signing_tokens
        SET verification_code_hash = $3,
            verification_code_expires_at = now() + interval '10 minutes'
        WHERE id = $1
          AND operating_company_id = $2::uuid
      `,
      [token.id, token.operating_company_id, codeHash]
    );
    if (verificationChannel === "email") {
      const email = String(token.verification_target ?? token.signer_email ?? "");
      if (!email) throw new Error("legal_signer_email_required");
      await enqueueOutboxEvent(
        client,
        "legal.contract.verification_email",
        { aggregate_type: "legal.contract_instances", aggregate_id: String(token.contract_instance_id) },
        {
          operating_company_id: String(token.operating_company_id),
          to: email,
          code,
        }
      );
    } else {
      const phone = String(token.verification_target ?? token.signer_phone ?? "");
      if (!phone) throw new Error("legal_signer_phone_required");
      const requested = input.channel ?? "sms";
      const eventType = requested === "sms" ? "twilio.sms.send" : "twilio.sms.send";
      await enqueueOutboxEvent(
        client,
        eventType,
        { aggregate_type: "legal.contract_instances", aggregate_id: String(token.contract_instance_id) },
        {
          operating_company_id: String(token.operating_company_id),
          to: phone,
          body: `IH 35 verification code: ${code}. Expires in 10 minutes.`,
          source: "legal.contract.verify_code",
        }
      );
    }

    await appendContractAuditLog(client, {
      operatingCompanyId: String(token.operating_company_id),
      contractTemplateId: String(token.template_id),
      contractInstanceId: String(token.contract_instance_id),
      eventType: "contract_sign_verification_started",
      eventPayload: {
        verification_channel: verificationChannel,
      },
      ipAddress: auditMeta.ipAddress ?? null,
      userAgent: auditMeta.userAgent ?? null,
    });

    return { ok: true };
  });
}

export async function confirmPublicSigningVerification(
  rawToken: string,
  payload: z.infer<typeof verifyConfirmSchema>,
  auditMeta: Pick<AuditMeta, "ipAddress" | "userAgent">
) {
  const input = verifyConfirmSchema.parse(payload);
  return withValidToken(rawToken, async (client, token) => {
    if (String(token.verification_channel) === "none") return { ok: true };
    if (!token.verification_code_hash || !token.verification_code_expires_at) throw new Error("legal_verification_code_not_started");
    const now = Date.now();
    const exp = new Date(String(token.verification_code_expires_at)).getTime();
    if (!Number.isFinite(exp) || exp <= now) throw new Error("legal_verification_code_expired");
    if (normalizeCodeForHash(input.code) !== String(token.verification_code_hash)) throw new Error("legal_verification_code_invalid");

    await client.query(
      `
        UPDATE legal.contract_signing_tokens
        SET verification_code_hash = NULL,
            verification_code_expires_at = NULL,
            verified_at = now()
        WHERE id = $1
          AND operating_company_id = $2::uuid
      `,
      [token.id, token.operating_company_id]
    );
    await appendContractAuditLog(client, {
      operatingCompanyId: String(token.operating_company_id),
      contractTemplateId: String(token.template_id),
      contractInstanceId: String(token.contract_instance_id),
      eventType: "contract_sign_verification_confirmed",
      eventPayload: {
        verification_channel: token.verification_channel,
      },
      ipAddress: auditMeta.ipAddress ?? null,
      userAgent: auditMeta.userAgent ?? null,
    });
    return { ok: true };
  });
}

async function uploadSignedPdfToR2(
  operatingCompanyId: string,
  contractInstanceId: string,
  pdfBuffer: Buffer,
  contentType: string
) {
  const r2Client = getR2Client();
  if (!r2Client) throw new Error("r2_not_configured");
  const key = `${operatingCompanyId}/legal/contracts/${contractInstanceId}/${crypto.randomUUID()}.pdf`;
  await r2Client.send(
    new PutObjectCommand({
      Bucket: getR2BucketName(),
      Key: key,
      Body: pdfBuffer,
      ContentType: contentType,
    })
  );
  return key;
}

export async function completePublicSigning(
  rawToken: string,
  payload: z.infer<typeof signatureCompleteSchema>,
  auditMeta: Pick<AuditMeta, "ipAddress" | "userAgent">
) {
  const input = signatureCompleteSchema.parse(payload);
  return withValidToken(rawToken, async (client, token) => {
    if (!["sent", "viewed"].includes(String(token.contract_status))) throw new Error("legal_contract_not_signable");

    // POSITIVE-PROOF verification gate (was a bypass): a fresh sms/email token has
    // verification_code_hash NULL, and confirmPublicSigningVerification also NULLs that column on a
    // SUCCESSFUL code check — the two are indistinguishable. We now require verified_at IS NOT NULL,
    // which is only set when a code is actually confirmed. Channel "none" still signs without a code.
    if (String(token.verification_channel) !== "none") {
      if (!token.verified_at) throw new Error("legal_verification_required_before_sign");
    }

    const signedAt = new Date().toISOString();

    // Render the signed PDF BEFORE any DB writes. The render needs no DB and is the only
    // failure-prone (Chromium/Puppeteer) step; running it first keeps signing atomic so a render
    // failure never leaves a half-written signature row. Order: gate → render → INSERT signature →
    // upload R2 → INSERT attachment → UPDATE instance/token.
    const pdf = await renderSignedContractPdf({
      templateCode: String(token.template_code),
      templateVersion: Number(token.template_version),
      contractInstanceId: String(token.contract_instance_id),
      language: String(token.language) as "en" | "es" | "bilingual",
      signerName: input.signed_by_name,
      contentHtmlEn: String(token.content_html_en ?? ""),
      contentHtmlEs: String(token.content_html_es ?? ""),
      filledVariables:
        token.filled_variables && typeof token.filled_variables === "object" && !Array.isArray(token.filled_variables)
          ? (token.filled_variables as Record<string, unknown>)
          : {},
      signedAtIso: signedAt,
      typedSignature: input.typed_signature,
      drawnSignatureSvg: input.drawn_signature_svg,
      ipAddress: auditMeta.ipAddress ?? null,
      userAgent: auditMeta.userAgent ?? null,
    });
    // 0-byte guard: an empty buffer would trip the documents.attachments size CHECK and surface as a
    // raw 23514 — map it to the clean render-failed error instead.
    if (!pdf.pdfBuffer || pdf.pdfBuffer.length === 0) throw new Error("legal_pdf_render_failed");

    const signatureRes = await client.query(
      `
        INSERT INTO legal.signatures (
          operating_company_id,
          contract_instance_id,
          signed_by_name,
          typed_signature,
          drawn_signature_svg,
          signer_language,
          signer_ip,
          signer_user_agent,
          verification_method,
          verification_reference,
          signed_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        RETURNING id
      `,
      [
        token.operating_company_id,
        token.contract_instance_id,
        input.signed_by_name,
        input.typed_signature,
        input.drawn_signature_svg,
        input.signer_language,
        auditMeta.ipAddress ?? null,
        auditMeta.userAgent ?? null,
        token.verification_channel,
        token.verification_target ?? null,
        signedAt,
      ]
    );
    const signatureId = signatureRes.rows[0]?.id;

    const r2ObjectKey = await uploadSignedPdfToR2(
      String(token.operating_company_id),
      String(token.contract_instance_id),
      pdf.pdfBuffer,
      pdf.mimeType
    );

    const attachmentInsert = await client.query(
      `
        INSERT INTO documents.attachments (
          operating_company_id,
          entity_type,
          entity_id,
          category,
          filename,
          content_type,
          size_bytes,
          sha256_hash,
          r2_object_key,
          r2_bucket,
          uploaded_by_user_id,
          notes
        )
        VALUES ($1,'manual',$2,'legal_doc',$3,$4,$5,$6,$7,$8,$9,$10)
        RETURNING id
      `,
      [
        token.operating_company_id,
        token.contract_instance_id,
        pdf.filename,
        pdf.mimeType,
        pdf.pdfBuffer.length,
        pdf.sha256,
        r2ObjectKey,
        getR2BucketName(),
        token.created_by_user_id,
        "legal_signed_pdf",
      ]
    );
    const signedAttachmentId = attachmentInsert.rows[0]?.id;

    await client.query(
      `
        UPDATE legal.contract_instances
        SET status = 'signed_electronically',
            signed_at = now(),
            signed_pdf_attachment_id = $3,
            updated_by_user_id = created_by_user_id
        WHERE id = $1
          AND operating_company_id = $2::uuid
      `,
      [token.contract_instance_id, token.operating_company_id, signedAttachmentId]
    );
    await client.query(
      `
        UPDATE legal.contract_signing_tokens
        SET consumed_at = now(),
            consumed_ip = $3,
            consumed_user_agent = $4
        WHERE id = $1
          AND operating_company_id = $2::uuid
      `,
      [token.id, token.operating_company_id, auditMeta.ipAddress ?? null, auditMeta.userAgent ?? null]
    );

    await appendContractAuditLog(client, {
      operatingCompanyId: String(token.operating_company_id),
      contractTemplateId: String(token.template_id),
      contractInstanceId: String(token.contract_instance_id),
      eventType: "contract_signed_electronically",
      eventPayload: {
        signature_id: signatureId,
        signed_pdf_attachment_id: signedAttachmentId,
        sha256: pdf.sha256,
      },
      actorName: input.signed_by_name,
      ipAddress: auditMeta.ipAddress ?? null,
      userAgent: auditMeta.userAgent ?? null,
    });

    // ROUND 435 — the EXECUTED PDF is filed too (docs.files, both ways, at its hubs), byte-identical to the signed copy.
    await fileContractPdfBestEffort(client as never, {
      operatingCompanyId: String(token.operating_company_id),
      contractInstanceId: String(token.contract_instance_id),
      actorUserId: token.created_by_user_id ? String(token.created_by_user_id) : null,
      stage: "signed",
      signedPdf: { pdfBuffer: pdf.pdfBuffer, filename: pdf.filename, mimeType: pdf.mimeType, sha256: pdf.sha256 },
    });

    // Phase 4 (operational, ON) + Phase 5 (Option-B financial handoff — link+consent+
    // event only, NO posting). Best-effort: a link/handoff failure must not void a
    // completed signature, but is surfaced in logs. The savepoint is what makes "best-effort" true: without it a failed
    // link statement poisons the signing transaction (25P02), the audit write below dies, and the signature rolls back.
    await client.query("SAVEPOINT contract_signed_links_handoff");
    try {
      await applySignedOperationalLinks(client, {
        operatingCompanyId: String(token.operating_company_id),
        contractInstanceId: String(token.contract_instance_id),
        signedAttachmentId: signedAttachmentId ? String(signedAttachmentId) : null,
        signedR2Key: r2ObjectKey,
        signedFileName: pdf.filename,
        actorUserId: token.created_by_user_id ? String(token.created_by_user_id) : null,
      });
      // ROUND 326: also stamp typed FKs + contract_instance_links from signer (create-time path may have been pre-316).
      if (token.created_by_user_id) {
        await syncContractInstanceLinkage(client as never, {
          operatingCompanyId: String(token.operating_company_id),
          contractInstanceId: String(token.contract_instance_id),
          actorUserId: String(token.created_by_user_id),
        });
      }
      await applySignedFinanceHandoff(client, {
        operatingCompanyId: String(token.operating_company_id),
        contractInstanceId: String(token.contract_instance_id),
        actorUserId: token.created_by_user_id ? String(token.created_by_user_id) : null,
      });
      await client.query("RELEASE SAVEPOINT contract_signed_links_handoff");
    } catch (linkErr) {
      await client.query("ROLLBACK TO SAVEPOINT contract_signed_links_handoff");
      await appendContractAuditLog(client, {
        operatingCompanyId: String(token.operating_company_id),
        contractInstanceId: String(token.contract_instance_id),
        eventType: "contract_links_handoff_failed",
        eventPayload: { error: String((linkErr as Error)?.message ?? linkErr) },
        actorName: input.signed_by_name,
      });
    }

    return {
      ok: true,
      contract_instance_id: token.contract_instance_id,
      signature_id: signatureId,
      signed_pdf_attachment_id: signedAttachmentId,
    };
  });
}

export async function getContractInstanceDetail(
  client: QueryableClient,
  args: { operatingCompanyId: string; contractInstanceId: string; actorUserId?: string | null }
) {
  // ROUND 326: repair missing contract_instance_links from signer/FKs before returning detail.
  if (args.actorUserId) {
    // Best-effort repair: the savepoint keeps a failed repair from poisoning the transaction (25P02) so the detail
    // reads below still run; the failure is logged, not dropped.
    await client.query("SAVEPOINT contract_detail_link_repair");
    try {
      await syncContractInstanceLinkage(client as never, {
        operatingCompanyId: args.operatingCompanyId,
        contractInstanceId: args.contractInstanceId,
        actorUserId: args.actorUserId,
      });
      await client.query("RELEASE SAVEPOINT contract_detail_link_repair");
    } catch (repairErr) {
      await client.query("ROLLBACK TO SAVEPOINT contract_detail_link_repair");
      console.warn(`[legal] contract ${logSafe(args.contractInstanceId)} link repair failed (detail still returns): ${logSafe(repairErr)}`);
    }
  }
  const instanceRes = await client.query(
    `
      SELECT ci.*, ct.display_name_en, ct.display_name_es
      FROM legal.contract_instances ci
      LEFT JOIN legal.contract_templates ct
        ON ct.id = ci.template_id
      WHERE ci.operating_company_id = $1::uuid
        AND ci.id = $2
      LIMIT 1
    `,
    [args.operatingCompanyId, args.contractInstanceId]
  );
  const instance = instanceRes.rows[0] ?? null;
  if (!instance) return null;
  const signatures = await client.query(
    `
      SELECT id, signed_by_name, typed_signature, signer_language, signer_ip, signed_at
      FROM legal.signatures
      WHERE operating_company_id = $1::uuid
        AND contract_instance_id = $2
      ORDER BY signed_at DESC
    `,
    [args.operatingCompanyId, args.contractInstanceId]
  );
  const audit = await client.query(
    `
      SELECT id, event_type, event_payload, actor_user_id, actor_name, ip_address, user_agent, created_at
      FROM legal.contract_audit_log
      WHERE operating_company_id = $1::uuid
        AND contract_instance_id = $2
      ORDER BY id DESC
      LIMIT 300
    `,
    [args.operatingCompanyId, args.contractInstanceId]
  );
  const links = await client.query(
    `
      SELECT id::text, link_type, target_schema, target_table, target_id::text, is_active, notes, created_at
        FROM legal.contract_instance_links
       WHERE operating_company_id = $1::uuid
         AND contract_instance_id = $2::uuid
         AND is_active
       ORDER BY link_type, created_at
    `,
    [args.operatingCompanyId, args.contractInstanceId]
  );
  return { ...instance, signatures: signatures.rows, audit_log: audit.rows, links: links.rows };
}

/** ROUND 326 — company-wide linkage sync + orphan report (engine only; no invented subjects). */
export async function syncCompanyContractLinkage(
  client: QueryableClient,
  args: { operatingCompanyId: string; actorUserId: string }
) {
  const sync = await syncAllContractInstanceLinkageForCompany(client as never, args);
  const matterOrphans = await listMatterLinkageOrphans(client as never, args.operatingCompanyId);
  return {
    ...sync,
    contract_orphans: sync.orphans,
    matter_orphans: matterOrphans,
    contract_orphan_count: sync.orphans.length,
    matter_orphan_count: matterOrphans.length,
  };
}

export { listContractLinkageOrphans, listMatterLinkageOrphans };

// Loads everything the PDF renderer needs for an existing instance: the instance metadata plus the
// template's content_html_en/es (which getContractInstanceDetail does NOT return — content lives on
// the template, not the instance row). Opco-scoped; returns null when the instance does not exist.
// Read-only — no writes, no R2. Used by the on-demand DRAFT pdf endpoint.
export async function getContractInstanceForRender(
  client: QueryableClient,
  args: { operatingCompanyId: string; contractInstanceId: string }
) {
  const res = await client.query(
    `
      SELECT
        ci.id,
        ci.template_code,
        ci.template_version,
        ci.signer_name,
        ci.language,
        ci.filled_variables,
        ct.content_html_en,
        ct.content_html_es
      FROM legal.contract_instances ci
      JOIN legal.contract_templates ct
        ON ct.id = ci.template_id
       AND ct.operating_company_id = ci.operating_company_id
      WHERE ci.operating_company_id = $1::uuid
        AND ci.id = $2
      LIMIT 1
    `,
    [args.operatingCompanyId, args.contractInstanceId]
  );
  return res.rows[0] ?? null;
}

/**
 * ROUND 8.12 — office bulk/single void. Marks draft/sent/viewed (and already-voided idempotent)
 * as voided. Signed contracts refuse — voiding an executed signature needs a dedicated legal path.
 */
export async function voidContractInstances(
  client: QueryableClient,
  args: {
    operatingCompanyId: string;
    contractInstanceIds: string[];
    reason?: string | null;
  } & AuditMeta
): Promise<{ voided: string[]; skipped: Array<{ id: string; reason: string }> }> {
  const ids = [...new Set(args.contractInstanceIds.map((id) => String(id)).filter(Boolean))];
  if (!ids.length) return { voided: [], skipped: [] };
  const voided: string[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  for (const id of ids) {
    const rowRes = await client.query(
      `
        SELECT id::text, status::text, voided_at, template_id::text
        FROM legal.contract_instances
        WHERE operating_company_id = $1::uuid AND id = $2::uuid
        LIMIT 1
      `,
      [args.operatingCompanyId, id]
    );
    const row = rowRes.rows[0] as
      | { id: string; status: string; voided_at: string | null; template_id: string | null }
      | undefined;
    if (!row) {
      skipped.push({ id, reason: "not_found" });
      continue;
    }
    if (row.voided_at || row.status === "voided") {
      voided.push(id); // idempotent
      continue;
    }
    if (row.status === "signed_electronically") {
      skipped.push({ id, reason: "signed_cannot_void" });
      continue;
    }
    await client.query(
      `
        UPDATE legal.contract_instances
        SET status = 'voided',
            voided_at = now(),
            updated_by_user_id = $3::uuid
        WHERE id = $1::uuid
          AND operating_company_id = $2::uuid
          AND voided_at IS NULL
      `,
      [id, args.operatingCompanyId, args.actorUserId ?? null]
    );
    await appendContractAuditLog(client, {
      operatingCompanyId: args.operatingCompanyId,
      contractTemplateId: row.template_id,
      contractInstanceId: id,
      eventType: "contract_voided",
      eventPayload: { reason: args.reason ?? null, prior_status: row.status },
      actorUserId: args.actorUserId ?? null,
      actorName: args.actorName ?? null,
      ipAddress: args.ipAddress ?? null,
      userAgent: args.userAgent ?? null,
    });
    voided.push(id);
  }
  return { voided, skipped };
}

export const contractSchemas = {
  contractCreateSchema,
  tokenSendSchema,
  signatureCompleteSchema,
  verifyStartSchema,
  verifyConfirmSchema,
};
