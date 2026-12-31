import { z } from 'zod'
import type { SyncPage } from './sync-adapter'

/**
 * Reads bookings from an HTTP API in a format REVINZO PROPOSES. No booking system has agreed to it, ABOOKBEAUTY included, and nothing
 * uses this class: it is not a `SyncAdapter`, because `source` has no value for it. Connecting it needs an authorized API, a new
 * migration and the owner's approval.
 *
 * GET {base}/v1/changes?cursor=…   Authorization: Bearer …
 */
const text = z.string().max(300)
const pageSchema = z.object({
  customers: z.array(z.object({ externalId: text, firstName: text, lastName: text.optional(), email: text.optional(), phone: text.optional(), language: text.optional() })).max(500),
  appointments: z.array(z.object({ externalId: text, customerExternalId: text, serviceName: text.optional(), staffName: text.optional(), startAt: text, status: text })).max(2000),
  nextCursor: z.string().min(1).max(500).nullable(),
})
const MAX_BYTES = 2_000_000

export class HttpBookingAdapter {
  readonly simulated = false

  constructor(
    private readonly config: { base: string; token: string },
    private readonly fetcher: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init),
  ) {
    if (!/^https:\/\/[a-z0-9.-]+$/.test(config.base)) throw new Error('booking_api_address')
  }

  /** Only reads. Errors carry a fixed code, never what the other side answered. */
  async fetchPage(cursor: string | null): Promise<SyncPage> {
    const url = `${this.config.base}/v1/changes${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`
    const res = await this.fetcher(url, { headers: { authorization: `Bearer ${this.config.token}`, accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) }).catch(() => null)
    if (!res?.ok) throw new Error('booking_api_unavailable')
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('booking_api_too_large')
    const body = await res.text()
    if (body.length > MAX_BYTES) throw new Error('booking_api_too_large')
    let json: unknown
    try {
      json = JSON.parse(body)
    } catch {
      throw new Error('booking_api_format')
    }
    const page = pageSchema.safeParse(json)
    if (!page.success) throw new Error('booking_api_format')
    return page.data
  }
}
