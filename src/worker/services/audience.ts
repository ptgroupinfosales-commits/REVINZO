import { DAY_MS, type Channel } from '../../shared/constants'
import type { SegmentRules } from '../../shared/domain/segments'
import type { Env, Tenant } from '../env'
import { addressKeys, type BlockReason } from './consent'
import { settleStatements } from './loyalty'
import { CUSTOMERS, queryCustomers, toSnapshot, type SnapshotRow } from './snapshots'
import type { CustomerSnapshot } from '../../shared/domain/segments'

/** The values for `matches`, as one JSON parameter. */
export const segmentValues = (rules: SegmentRules[], now: Date): string => {
  const ago = (days: number | null) => days === null ? null : new Date(now.getTime() - days * DAY_MS).toISOString()
  return JSON.stringify(rules.map((r) => ({ ...r, visitedSince: ago(r.lastVisitWithinDays), notSince: ago(r.lastVisitBeforeDays) })))
}

/**
 * A condition on `x` (a row of CUSTOMERS) for the rules at `index` of parameter ?3.
 * Different criteria combine with AND; values inside one criterion with OR.
 */
export function matches(r: SegmentRules, index = 0): string {
  const value = (key: string) => `(?3 ->> '$[${index}].${key}')`
  const list = (key: string) => `(SELECT value FROM json_each(?3, '$[${index}].${key}'))`
  return [
    // Uses the parameter even when a segment has no rules: SQLite refuses a value that nobody asks for.
    '?3 IS NOT NULL',
    r.excludeBooked && `x.status NOT IN ('booked','unresolved')`,
    r.retention.length && `x.status IN ${list('retention')}`,
    r.languages.length && `x.language IN ${list('languages')}`,
    r.staffIds.length && `x.preferred_staff_id IN ${list('staffIds')}`,
    r.minVisits !== null && `x.visit_count >= ${value('minVisits')}`,
    r.maxVisits !== null && `x.visit_count <= ${value('maxVisits')}`,
    r.minPoints !== null && `x.points >= ${value('minPoints')}`,
    r.lastVisitWithinDays !== null && `x.last_visit_at >= ${value('visitedSince')}`,
    r.lastVisitBeforeDays !== null && `x.last_visit_at <= ${value('notSince')}`,
    // Last: these look into other tables.
    r.tags.length && `EXISTS (SELECT 1 FROM customer_tags g WHERE g.tenant_id = ?1 AND g.customer_id = x.id AND g.tag IN ${list('tags')})`,
    r.serviceIds.length && `EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = ?1 AND a.customer_id = x.id AND a.status = 'completed' AND a.start_at <= x.now AND a.service_id IN ${list('serviceIds')})`,
  ].filter(Boolean).join(' AND ')
}

/** Rules about points need the balance of today. */
export async function settleFor(env: Env, tenantId: string, rules: SegmentRules[]): Promise<void> {
  if (rules.some((r) => r.minPoints !== null)) await env.DB.batch(settleStatements(env, tenantId, null))
}

export interface Audience {
  matched: number
  eligible: number
  excluded: Partial<Record<BlockReason, number>>
  /** The first ones by name. */
  sample: CustomerSnapshot[]
}

/**
 * Everyone who matches, with the reason they may not get marketing on channel ?4. The order of the reasons is that of `contactBlock`,
 * which decides again before each message goes out.
 */
const audienceSql = (rules: SegmentRules, channel: Channel) => {
  const [address, key] = channel === 'email' ? ['x.email', 'x.email_key'] : ['x.phone', 'x.phone_key']
  return `(SELECT x.*, CASE WHEN COALESCE(${address}, '') = '' THEN 'no_address' WHEN p.reason IS NOT NULL THEN 'suppressed' WHEN n.status = 'withdrawn' THEN 'opted_out' WHEN n.status IS NULL THEN 'no_consent' END AS block
    FROM ${CUSTOMERS} x LEFT JOIN consents n ON n.tenant_id = ?1 AND n.customer_id = x.id AND n.channel = ?4 AND n.purpose = 'marketing'
    LEFT JOIN suppressions p ON p.tenant_id = ?1 AND p.channel = ?4 AND p.address_hash = ${key} WHERE ${matches(rules)})`
}

const SAMPLE = 25

/** Who matches the rules and may be contacted for marketing on this channel right now. */
export async function buildAudience(env: Env, tenant: Tenant, rules: SegmentRules, channel: Channel, now: Date): Promise<Audience> {
  await settleFor(env, tenant.id, [rules])
  await addressKeys(env, tenant.id, channel)
  const from = audienceSql(rules, channel)
  const values = [segmentValues([rules], now), channel]
  const [counts, sample] = await queryCustomers(env, tenant, now, [
    [`SELECT block, COUNT(*) AS n FROM ${from} GROUP BY block`, ...values],
    [`SELECT * FROM ${from} WHERE block IS NULL ORDER BY first_name COLLATE NOCASE, last_name COLLATE NOCASE, id LIMIT ${SAMPLE}`, ...values],
  ])
  const audience: Audience = { matched: 0, eligible: 0, excluded: {}, sample: (sample as unknown as SnapshotRow[]).map(toSnapshot) }
  for (const { block, n } of counts as { block: BlockReason | null; n: number }[]) {
    audience.matched += n
    if (block) audience.excluded[block] = n
    else audience.eligible = n
  }
  return audience
}

/**
 * Writes the frozen audience of a campaign, only while it is the submission of ?2's moment. Who is left out to compare with is
 * drawn at random here, so nobody can choose. Runs in SQL: a list of 50,000 ids is too long to pass on.
 */
export const freezeAudience = (rules: SegmentRules, channel: Channel): string =>
  `INSERT INTO campaign_recipients (tenant_id, campaign_id, customer_id, control)
   SELECT ?1, ?5, id, ROW_NUMBER() OVER (ORDER BY random()) <= COUNT(*) OVER () * ?6 / 100 FROM ${audienceSql(rules, channel)} WHERE block IS NULL
     AND EXISTS (SELECT 1 FROM campaigns WHERE id = ?5 AND tenant_id = ?1 AND status = 'pending_approval' AND submitted_at = ?7)`
