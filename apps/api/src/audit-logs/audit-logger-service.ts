import type { Request } from "express";
import type {
  AuditLogQuery,
  TenantAuditLog,
} from "@pagepilot/contracts";
import type {
  AuditLogsStore,
  LogAuditEventInput,
} from "./audit-logs-store.js";

const SENSITIVE_KEY_PATTERN =
  /password|token|secret|key|credential|auth|signature|cookie|bearer|private|hash/i;
const MAX_DETAIL_STRING_LENGTH = 1000;

/**
 * Deeply sanitizes and redacts sensitive security fields from audit details.
 * Prevents credentials, API keys, webhook secrets, and sensitive tokens from
 * being recorded in append-only audit storage.
 */
export function sanitizeAuditDetails(
  details: Record<string, unknown>,
): Record<string, unknown> {
  function sanitizeValue(key: string, value: unknown): unknown {
    if (value === null || value === undefined) {
      return value;
    }

    if (typeof value === "object") {
      if (Array.isArray(value)) {
        if (SENSITIVE_KEY_PATTERN.test(key)) {
          return "[REDACTED]";
        }
        return value.map((item, idx) => sanitizeValue(String(idx), item));
      }
      const sanitizedObj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        sanitizedObj[k] = sanitizeValue(k, v);
      }
      return sanitizedObj;
    }

    if (SENSITIVE_KEY_PATTERN.test(key)) {
      return "[REDACTED]";
    }

    if (typeof value === "string") {
      if (value.length > MAX_DETAIL_STRING_LENGTH) {
        return value.slice(0, MAX_DETAIL_STRING_LENGTH) + "...[TRUNCATED]";
      }
      return value;
    }

    return value;
  }

  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    result[k] = sanitizeValue(k, v);
  }
  return result;
}

/**
 * Helper to extract client IP address and user agent from Express request.
 */
function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  } else if (Array.isArray(forwarded) && forwarded.length > 0) {
    const first = forwarded[0]?.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers["x-real-ip"];
  if (typeof realIp === "string" && realIp.length > 0) return realIp.trim();
  const maybeIp = (req as { ip?: string }).ip;
  if (typeof maybeIp === "string" && maybeIp.length > 0) return maybeIp;
  return req.socket.remoteAddress ?? "unknown";
}

/**
 * Extracts actor context from an authenticated Express request.
 */
export function extractAuditContext(req: Request): {
  organizationId: string;
  actorUserId: string | null;
  actorRole: "owner" | "admin" | "member" | "viewer" | "system" | null;
  ipAddress: string | null;
  userAgent: string | null;
} {
  const organizationId = req.workspace?.organization.id ?? "";
  const actorUserId = req.user?.id ?? null;
  const actorRole = ((req as any).membership?.role ?? req.workspace?.role) as any ?? null;
  const ipAddress = getClientIp(req);
  const userAgent = (req.headers["user-agent"] as string) ?? null;

  return {
    organizationId,
    actorUserId,
    actorRole,
    ipAddress,
    userAgent,
  };
}

export interface DrainResult {
  processed: number;
  succeeded: number;
  failed: number;
}

/**
 * Reusable server-side AuditLoggerService.
 * Enforces non-blocking execution, deep redaction, and outbox durability.
 */
export class AuditLoggerService {
  private readonly store: AuditLogsStore;

  constructor(store: AuditLogsStore) {
    this.store = store;
  }

  /**
   * Records a security or business-critical audit event.
   * Deeply sanitizes details before write.
   * If primary write fails, durably stages event in the outbox without failing the calling mutation.
   */
  async log(input: LogAuditEventInput): Promise<TenantAuditLog | null> {
    const sanitizedDetails = sanitizeAuditDetails(input.details ?? {});
    const sanitizedInput: LogAuditEventInput = {
      ...input,
      details: sanitizedDetails,
    };

    try {
      return await this.store.log(sanitizedInput);
    } catch (err: any) {
      console.warn(
        `[audit-logger] Primary audit log insert failed for action '${input.action}'. Queuing to outbox:`,
        err.message,
      );

      try {
        await this.store.queueOutbox(sanitizedInput, err.message);
      } catch (outboxErr: any) {
        console.error(
          `[audit-logger] CRITICAL: Failed to queue audit event to outbox for action '${input.action}':`,
          outboxErr.message,
        );
      }

      // Non-blocking contract: never break the underlying user mutation on audit logging failure
      return null;
    }
  }

  /**
   * Concurrency-safe drain worker that claims pending outbox events
   * and attempts to persist them into public.tenant_audit_logs.
   */
  async drainOutbox(batchSize: number = 10): Promise<DrainResult> {
    let claimed = [];
    try {
      claimed = await this.store.claimOutboxEvents(batchSize);
    } catch (err: any) {
      console.error("[audit-logger] Failed to claim outbox events:", err.message);
      return { processed: 0, succeeded: 0, failed: 0 };
    }

    if (claimed.length === 0) {
      return { processed: 0, succeeded: 0, failed: 0 };
    }

    let succeeded = 0;
    let failed = 0;

    for (const item of claimed) {
      try {
        const payload = item.payload as unknown as LogAuditEventInput;
        await this.store.log(payload);
        await this.store.finalizeOutboxEvent(item.id, true);
        succeeded += 1;
      } catch (err: any) {
        console.warn(
          `[audit-logger] Failed to drain outbox event ${item.id} (attempt ${item.attempts}):`,
          err.message,
        );
        await this.store.finalizeOutboxEvent(item.id, false, err.message);
        failed += 1;
      }
    }

    return {
      processed: claimed.length,
      succeeded,
      failed,
    };
  }

  /**
   * Queries paginated and filtered tenant audit logs for an organization.
   */
  async query(
    orgId: string,
    filter: AuditLogQuery,
  ): Promise<{ logs: TenantAuditLog[]; total: number }> {
    return this.store.query(orgId, filter);
  }
}
