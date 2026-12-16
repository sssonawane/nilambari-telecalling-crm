import type { Request } from 'express';
import type { PoolClient } from 'pg';

export type AuditInput = {
  req?: Request;
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  details?: Record<string, unknown>;
};

export async function audit(c: PoolClient, input: AuditInput): Promise<void> {
  const userId = input.actorId !== undefined ? input.actorId : input.req?.user?.id ?? null;
  const role = input.actorRole !== undefined ? input.actorRole : input.req?.user?.role ?? null;
  const ip = input.req?.ip ?? null;
  await c.query(
    `INSERT INTO audit_logs(user_id, actor_role, action, entity_type, entity_id, details, ip)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)`,
    [userId, role, input.action, input.entityType ?? null, input.entityId ?? null, JSON.stringify(input.details ?? {}), ip],
  );
}

export async function notifyAdmins(
  c: PoolClient,
  type: string,
  message: string,
  entityType?: string,
  entityId?: string,
): Promise<void> {
  await c.query(
    `INSERT INTO admin_notifications(type, message, entity_type, entity_id) VALUES ($1,$2,$3,$4)`,
    [type, message, entityType ?? null, entityId ?? null],
  );
}
