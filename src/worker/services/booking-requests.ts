import type { Env, Tenant } from '../env'
import { readToken, signToken } from '../lib/crypto'
import { cardHolder } from './loyalty'

/** How far ahead a customer can ask. */
export const REQUEST_DAYS = 90

/** Today where the business is, as YYYY-MM-DD. */
export const localDay = (at: Date, timezone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

/** An own booking page always goes first. Requests are for businesses without one. */
export const takesRequests = (tenant: Tenant, modules: { rebook: boolean }): boolean =>
  modules.rebook && tenant.settings.contact.bookingRequests && tenant.settings.contact.bookingUrl === ''

/** Carries the version of the loyalty card, so a link that got around stops working together with the card. */
export async function requestUrl(env: Env, tenantId: string, customerId: string, version?: number): Promise<string> {
  const v = version ?? (await env.DB.prepare('SELECT card_version FROM customers WHERE tenant_id = ? AND id = ?').bind(tenantId, customerId).first<number>('card_version')) ?? 0
  return `${env.PUBLIC_ORIGIN}/b/${await signToken(env.APP_SECRET, 'booking', [tenantId, customerId, String(v)])}`
}

/** Business and customer behind a link, also after two profiles were merged. The link of a loyalty card opens the form too. */
export async function readRequestToken(env: Env, token: string): Promise<{ tenantId: string; customerId: string } | null> {
  const parts = (await readToken(env.APP_SECRET, 'booking', token)) ?? (await readToken(env.APP_SECRET, 'loyalty_card', token))
  const customerId = parts && (await cardHolder(env, parts))
  return customerId ? { tenantId: parts[0]!, customerId } : null
}
