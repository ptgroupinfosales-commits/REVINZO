import type { Channel } from '../../shared/constants'

export interface OutboundMessage {
  /** Providers must treat a repeated key as the same message. */
  idempotencyKey: string
  messageId: string
  tenantId: string
  channel: Channel
  to: string
  subject: string
  body: string
  unsubscribeUrl: string | null
  attempt: number
}

export type SendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; permanent: boolean; code: string }

/**
 * Implement this for each real provider. V1 ships only the mock. A real implementation needs an official API,
 * approved credentials and a separate go-ahead; see docs/ARCHITECTURE.md.
 */
export interface MessageProvider {
  readonly key: string
  /** Simulated providers never contact anyone, and the UI says so. */
  readonly simulated: boolean
  /**
   * Whether a crash between "sent" and "recorded" can be retried safely. When false, such a message is
   * marked failed with `unknown_outcome` instead of risking a duplicate.
   */
  readonly supportsIdempotency: boolean
  /** How many messages may be on their way at the same moment. An emergency stop cannot call these back. Default 1. */
  readonly parallel?: number
  send(message: OutboundMessage): Promise<SendResult>
}
