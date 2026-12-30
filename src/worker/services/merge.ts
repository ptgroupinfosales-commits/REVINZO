import type { Env, Tenant } from '../env'
import { auditStatement } from '../lib/audit'
import { ApiError } from '../lib/errors'
import { getCustomer } from './customers'

const MAX_NOTES = 2000

/**
 * Moves everything from `otherId` to `keepId` and removes the empty profile, in one transaction.
 * Consent follows the address it was given for, and an opt-out on either profile always wins.
 */
export async function mergeCustomers(env: Env, tenant: Tenant, keepId: string, otherId: string, actorId: string): Promise<void> {
  if (keepId === otherId) throw new ApiError(409, 'contact_mismatch')
  const [keep, other] = await Promise.all([getCustomer(env, tenant.id, keepId), getCustomer(env, tenant.id, otherId)])
  // Merging cannot be undone, so it is only offered for profiles that share an address.
  if (!((keep.email && keep.email === other.email) || (keep.phone && keep.phone === other.phone))) throw new ApiError(409, 'contact_mismatch')
  // The booking system would recreate the second one with the next sync.
  if (keep.external_id && other.external_id) throw new ApiError(409, 'both_synced')
  const notes = [...new Set([keep.notes, other.notes].filter(Boolean))].join('\n\n')
  if (notes.length > MAX_NOTES) throw new ApiError(409, 'merge_notes_too_long')

  const at = new Date().toISOString()
  const email = keep.email ?? other.email
  const phone = keep.phone ?? other.phone
  const sql = (text: string, ...rest: unknown[]) => env.DB.prepare(text).bind(tenant.id, keepId, otherId, ...rest)
  await env.DB.batch([
    sql(
      `INSERT INTO consents (tenant_id, customer_id, channel, purpose, status, updated_at)
       SELECT ?1, ?2, k.channel, k.purpose, CASE WHEN SUM(k.status = 'withdrawn') > 0 THEN 'withdrawn' ELSE 'granted' END, MAX(k.updated_at)
       FROM consents k JOIN customers c ON c.tenant_id = k.tenant_id AND c.id = k.customer_id
       WHERE k.tenant_id = ?1 AND k.customer_id IN (?2, ?3)
         AND (k.status = 'withdrawn' OR CASE k.channel WHEN 'email' THEN c.email = ?4 ELSE c.phone = ?5 END)
       GROUP BY k.channel, k.purpose
       ON CONFLICT DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
      email,
      phone,
    ),
    // The evidence itself cannot be changed, so it is copied before the old profile goes.
    sql(
      `INSERT INTO consent_events (id, tenant_id, customer_id, channel, purpose, action, source, evidence, actor_user_id, created_at, confirmed_at)
       SELECT lower(hex(randomblob(16))), tenant_id, ?2, channel, purpose, action, source, evidence, actor_user_id, created_at, confirmed_at FROM consent_events WHERE tenant_id = ?1 AND customer_id = ?3`,
    ),
    sql(`INSERT INTO customer_tags (tenant_id, customer_id, tag) SELECT tenant_id, ?2, tag FROM customer_tags WHERE tenant_id = ?1 AND customer_id = ?3 ON CONFLICT DO NOTHING`),
    sql('UPDATE appointments SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    // One person must not get the same campaign twice, and a reminder to return depends on the combined visits.
    sql(
      `UPDATE messages SET status = 'cancelled', reason = 'merged', updated_at = ?4 WHERE tenant_id = ?1 AND customer_id = ?3 AND status IN ('queued','leased')
         AND (kind = 'rebook_reminder' OR EXISTS (SELECT 1 FROM messages k WHERE k.tenant_id = ?1 AND k.customer_id = ?2 AND k.campaign_id = messages.campaign_id))`,
      at,
    ),
    sql('UPDATE messages SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    sql('UPDATE feedback SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    sql('UPDATE checkins SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    // At most one open request remains: the one of the profile that is kept.
    sql('UPDATE OR IGNORE booking_requests SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    sql(
      `INSERT INTO campaign_recipients (tenant_id, campaign_id, customer_id, control) SELECT r.tenant_id, r.campaign_id, ?2, r.control FROM campaign_recipients r WHERE r.tenant_id = ?1 AND r.customer_id = ?3 ON CONFLICT DO NOTHING`,
    ),
    sql('UPDATE loyalty_entries SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    sql('UPDATE referral_codes SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    // Nobody invites themselves, and each person is invited once.
    sql('DELETE FROM referrals WHERE tenant_id = ?1 AND ((referrer_id = ?2 AND customer_id = ?3) OR (referrer_id = ?3 AND customer_id = ?2))'),
    sql('UPDATE referrals SET referrer_id = ?2 WHERE tenant_id = ?1 AND referrer_id = ?3'),
    sql('UPDATE OR IGNORE referrals SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    // Keeps later erasure complete: the import history then points to the profile that remains.
    sql('UPDATE import_rows SET entity_id = CASE entity_id WHEN ?3 THEN ?2 ELSE entity_id END, match_id = CASE match_id WHEN ?3 THEN ?2 ELSE match_id END WHERE tenant_id = ?1 AND ?3 IN (entity_id, match_id)'),
    sql('UPDATE customer_aliases SET customer_id = ?2 WHERE tenant_id = ?1 AND customer_id = ?3'),
    // A card link that was replaced before the merge stays dead.
    sql('INSERT INTO customer_aliases (tenant_id, old_id, customer_id, card_version) SELECT tenant_id, id, ?2, card_version FROM customers WHERE tenant_id = ?1 AND id = ?3'),
    env.DB.prepare('DELETE FROM customers WHERE tenant_id = ? AND id = ?').bind(tenant.id, otherId),
    env.DB.prepare(
      `UPDATE customers SET last_name = ?, email = ?, phone = ?, language = ?, preferred_staff_id = ?, birthday = ?, notes = ?, external_source = ?, external_id = ?, created_at = ?, updated_at = ? WHERE tenant_id = ? AND id = ?`,
    ).bind(
      keep.last_name || other.last_name,
      email,
      phone,
      keep.language ?? other.language,
      keep.preferred_staff_id ?? other.preferred_staff_id,
      keep.birthday ?? other.birthday,
      notes,
      keep.external_source ?? other.external_source,
      keep.external_id ?? other.external_id,
      keep.created_at < other.created_at ? keep.created_at : other.created_at,
      at,
      tenant.id,
      keepId,
    ),
    auditStatement(env.DB, { tenantId: tenant.id, actorId, action: 'customer.merged', targetType: 'customer', targetId: keepId, metadata: { removed: otherId } }),
  ])
}
