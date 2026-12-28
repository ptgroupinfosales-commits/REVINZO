import type { AppointmentStatus } from '../../shared/constants'

/** Raw records as an external booking system would deliver them: every field is untrusted. */
export interface ExternalCustomer {
  externalId: string
  firstName: string
  lastName?: string
  email?: string
  phone?: string
  language?: string
}
export interface ExternalAppointment {
  externalId: string
  customerExternalId: string
  serviceName?: string
  staffName?: string
  startAt: string
  status: AppointmentStatus | string
}
export interface SyncPage {
  customers: ExternalCustomer[]
  appointments: ExternalAppointment[]
  /** Null on the last page. */
  nextCursor: string | null
}

/**
 * One implementation per authorized booking-system API. Adapters only read, never write back, and never carry
 * marketing consent: consent belongs to REVINZO's own evidence trail.
 */
export interface SyncAdapter {
  readonly source: 'abookbeauty_mock'
  /** Mock adapters return synthetic data, and the UI says so. */
  readonly simulated: boolean
  fetchPage(cursor: string | null): Promise<SyncPage>
}
