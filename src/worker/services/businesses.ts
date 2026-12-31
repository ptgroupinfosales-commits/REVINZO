import type { z } from 'zod'
import { CARE_KINDS } from '../../shared/constants'
import { DEFAULT_CAMPAIGN_TEMPLATES, DEFAULT_CARE, SERVICE_PRESETS } from '../../shared/presets'
import type { businessSchema } from '../../shared/schemas'
import { settingsSchema } from '../../shared/settings'
import type { Env } from '../env'
import { auditStatement } from '../lib/audit'
import { newId, randomToken } from '../lib/crypto'
import { storedKind } from './care'
import { trialStatements } from './plans'

/** A complete new business with its owner. The person must exist or be added earlier in the same batch. */
export function createBusinessStatements(env: Env, tenantId: string, userId: string, b: z.output<typeof businessSchema>): D1PreparedStatement[] {
  const db = env.DB
  const at = new Date().toISOString()
  return [
    db.prepare(
      'INSERT INTO tenants (id, name, business_type, country, timezone, default_language, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(tenantId, b.name, b.businessType, b.country, b.timezone, b.defaultLanguage, JSON.stringify(settingsSchema.parse({})), at, at),
    db.prepare(`INSERT INTO memberships (tenant_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)`).bind(tenantId, userId, at),
    db.prepare('INSERT INTO qr_pages (tenant_id, code, config, updated_at) VALUES (?, ?, ?, ?)').bind(tenantId, randomToken(9), '{}', at),
    ...SERVICE_PRESETS[b.businessType][b.defaultLanguage].map(([name, days]) =>
      db.prepare('INSERT INTO services (id, tenant_id, name, return_interval_days, created_at) VALUES (?, ?, ?, ?, ?)').bind(newId(), tenantId, name, days, at),
    ),
    ...DEFAULT_CAMPAIGN_TEMPLATES.map((t) =>
      db.prepare(`INSERT INTO templates (id, tenant_id, name, kind, content, created_at, updated_at) VALUES (?, ?, ?, 'campaign', ?, ?, ?)`)
        .bind(newId(), tenantId, t.name[b.defaultLanguage], JSON.stringify(t.content), at, at),
    ),
    // Care rules exist from the start but stay off until the owner enables them.
    ...CARE_KINDS.map((kind) =>
      db.prepare('INSERT INTO care_rules (id, tenant_id, kind, variant, channel, offset_hours, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(newId(), tenantId, storedKind(kind).kind, storedKind(kind).variant, 'email', DEFAULT_CARE[kind].offsetHours, JSON.stringify(DEFAULT_CARE[kind].content), at, at),
    ),
    ...trialStatements(env, tenantId, userId, at),
    auditStatement(db, { tenantId, actorId: userId, action: 'business.created' }),
  ]
}
