import type { SendResult } from '../providers/message-provider'

/** Emails of the platform itself: accounts and confirmations. Campaigns never use this; see providers/message-provider.ts. */
export interface SystemEmail {
  kind: string
  to: string
  subject: string
  text: string
  html: string
  /** A UUID. The provider recognises a repeat for a short time only. */
  idempotencyKey: string
}

export interface EmailTransport {
  /** 'simulated' and 'sandbox' reach nobody. */
  readonly mode: 'simulated' | 'sandbox' | 'live'
  send(email: SystemEmail): Promise<SendResult>
}
