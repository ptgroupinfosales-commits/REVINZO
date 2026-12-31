import type { MessageProvider, OutboundMessage, SendResult } from './message-provider'

/**
 * Records a delivery in the local database and contacts nobody. Special test addresses:
 *   name+fail@…  or a phone ending in 0000 → permanent failure
 *   name+flaky@… or a phone ending in 0001 → fails once, then succeeds
 */
export class MockMessageProvider implements MessageProvider {
  readonly key = 'mock'
  readonly simulated = true
  readonly supportsIdempotency = true
  readonly parallel = 5

  constructor(private readonly db: D1Database) {}

  async send(m: OutboundMessage): Promise<SendResult> {
    if (/\+fail@/.test(m.to) || /^\+\d+0000$/.test(m.to)) return { ok: false, permanent: true, code: 'invalid_recipient' }
    if ((/\+flaky@/.test(m.to) || /^\+\d+0001$/.test(m.to)) && m.attempt < 2) {
      return { ok: false, permanent: false, code: 'temporarily_unavailable' }
    }
    await this.db
      .prepare(
        `INSERT INTO mock_deliveries (idempotency_key, tenant_id, message_id, channel, created_at)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      )
      .bind(`${m.tenantId}:${m.idempotencyKey}`, m.tenantId, m.messageId, m.channel, new Date().toISOString())
      .run()
    return { ok: true, providerMessageId: `mock-${m.messageId}` }
  }
}
