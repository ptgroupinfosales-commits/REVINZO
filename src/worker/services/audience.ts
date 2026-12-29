import type { Channel } from '../../shared/constants'
import { matchesSegment, type CustomerSnapshot, type SegmentRules } from '../../shared/domain/segments'
import type { Env, Tenant } from '../env'
import { contactBlock, loadConsentState, type BlockReason } from './consent'
import { allBalances } from './loyalty'
import { loadSnapshots } from './snapshots'

export interface Audience {
  matched: number
  eligible: CustomerSnapshot[]
  excluded: Partial<Record<BlockReason, number>>
}

/** All customers, with their points when one of the rules needs them. */
export async function loadCustomersFor(env: Env, tenant: Tenant, rules: SegmentRules[], now: Date): Promise<CustomerSnapshot[]> {
  const snapshots = await loadSnapshots(env, tenant, now)
  if (rules.every((r) => r.minPoints === null)) return snapshots
  const points = await allBalances(env, tenant.id)
  return snapshots.map((s) => ({ ...s, points: points.get(s.id) ?? 0 }))
}

/** Who matches the rules and may be contacted for marketing on this channel right now. */
export async function buildAudience(env: Env, tenant: Tenant, rules: SegmentRules, channel: Channel, now: Date): Promise<Audience> {
  const matched = (await loadCustomersFor(env, tenant, [rules], now)).filter((s) => matchesSegment(s, rules, now))
  const state = await loadConsentState(env, tenant.id, channel)
  const audience: Audience = { matched: matched.length, eligible: [], excluded: {} }
  for (const customer of matched) {
    const block = await contactBlock(env, tenant.id, customer, channel, 'marketing', state, tenant.settings.messaging.transactionalRequiresConsent)
    if (block) audience.excluded[block] = (audience.excluded[block] ?? 0) + 1
    else audience.eligible.push(customer)
  }
  return audience
}
