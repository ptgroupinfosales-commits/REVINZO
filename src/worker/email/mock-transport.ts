import type { Env } from '../env'
import { newId } from '../lib/crypto'
import type { SendResult } from '../providers/message-provider'
import type { EmailTransport, SystemEmail } from './transport'

/** Contacts nobody. The text is kept for one day, so that links can be opened during development. */
export class MockEmailTransport implements EmailTransport {
  readonly mode = 'simulated'

  constructor(private readonly db: D1Database) {}

  async send(m: SystemEmail): Promise<SendResult> {
    if (/\+fail@/.test(m.to)) return { ok: false, permanent: true, code: 'invalid_recipient' }
    const id = newId()
    await this.db
      .prepare('INSERT INTO mock_emails (id, kind, recipient, subject, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, m.kind, m.to, m.subject, m.text, new Date().toISOString())
      .run()
    return { ok: true, providerMessageId: id }
  }
}

export const readMailbox = async (env: Env) =>
  (await env.DB.prepare('SELECT id, kind, recipient, subject, body, created_at AS createdAt FROM mock_emails ORDER BY created_at DESC, rowid DESC LIMIT 50').all()).results
