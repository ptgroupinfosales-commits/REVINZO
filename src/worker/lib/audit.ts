import { newId } from './crypto'

export interface AuditEntry {
  tenantId: string | null
  actorId?: string | null
  actorType?: 'user' | 'platform_admin' | 'system' | 'public'
  action: string
  targetType?: string
  targetId?: string
  /** Counts, codes and settings only. Never names, contact details or message text. */
  metadata?: Record<string, string | number | boolean | null>
}

/** Returned as a statement so it can commit atomically with the change it describes. */
export function auditStatement(db: D1Database, e: AuditEntry): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs (id, tenant_id, actor_user_id, actor_type, action, target_type, target_id, metadata, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      newId(),
      e.tenantId,
      e.actorId ?? null,
      e.actorType ?? 'user',
      e.action,
      e.targetType ?? null,
      e.targetId ?? null,
      JSON.stringify(e.metadata ?? {}),
      new Date().toISOString(),
    )
}
