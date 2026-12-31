import { DAY_MS } from '../../shared/constants'
import type { ExternalAppointment, ExternalCustomer, SyncAdapter, SyncPage } from './sync-adapter'

const FIRST = ['Anna', 'Bram', 'Chi', 'Daan', 'Eva', 'Filip', 'Hana', 'Jana', 'Lotte', 'Minh', 'Noor', 'Peter']
const LAST = ['Example', 'Sample', 'Demo', 'Test']
const LANGS = ['nl', 'en', 'vi', 'sk']
const PER_PAGE = 12

/**
 * Synthetic data in the shape a future authorized ABOOKBEAUTY API might use. It has no network access and no
 * connection to the real ABOOKBEAUTY. Two records are deliberately broken to exercise error reporting.
 */
export class MockAbookBeautyAdapter implements SyncAdapter {
  readonly source = 'abookbeauty_mock' as const
  readonly simulated = true

  constructor(
    private readonly now: Date,
    private readonly services: string[],
  ) {}

  async fetchPage(cursor: string | null): Promise<SyncPage> {
    const page = cursor ? Number(cursor) : 0
    // Anchored to the calendar day, so repeated runs return identical visits.
    const today = Math.floor(this.now.getTime() / DAY_MS) * DAY_MS
    const at = (daysAgo: number) => new Date(today - daysAgo * DAY_MS + 10 * 3_600_000).toISOString()
    const customers: ExternalCustomer[] = []
    const appointments: ExternalAppointment[] = []

    for (let i = page * PER_PAGE; i < (page + 1) * PER_PAGE; i++) {
      const n = String(i + 1).padStart(3, '0')
      const customerExternalId = `mock-c-${n}`
      const firstName = FIRST[i % FIRST.length]!
      customers.push({
        externalId: customerExternalId,
        firstName,
        lastName: `${LAST[i % LAST.length]!} ${n}`,
        email: i === 5 ? 'not-an-email' : `mock.${firstName.toLowerCase()}.${n}@example.com`,
        language: LANGS[i % 4],
      })
      const serviceName = this.services.length ? this.services[i % this.services.length] : undefined
      const rhythm = 18 + (i % 5) * 7
      const lastVisit = (i * 11) % 130
      // External ids are derived from the visit date: the same visit always keeps its id.
      for (let v = 0; v < 1 + (i % 5); v++) {
        const startAt = at(lastVisit + 1 + v * rhythm)
        appointments.push({ externalId: `mock-a-${n}-${startAt.slice(0, 10)}`, customerExternalId, serviceName, startAt, status: 'completed' })
      }
      if (i % 6 === 0) {
        const startAt = at(-(3 + (i % 10)))
        appointments.push({ externalId: `mock-a-${n}-${startAt.slice(0, 10)}`, customerExternalId, serviceName, startAt, status: 'booked' })
      }
    }
    if (page === 1) appointments.push({ externalId: 'mock-a-broken', customerExternalId: 'mock-c-missing', startAt: at(5), status: 'completed' })
    return { customers, appointments, nextCursor: page < 2 ? String(page + 1) : null }
  }
}
