import { normalizeEmail } from '../../shared/domain/phone'
import type { Env } from '../env'
import { log } from '../lib/log'
import { BrevoCampaignProvider, LiveProvider, TwilioSmsProvider } from './live-providers'
import type { MessageProvider } from './message-provider'
import { MockMessageProvider } from './mock-message-provider'

/**
 * The first lock. Settings alone can never make REVINZO contact real customers: the owner has to approve it, and then this line
 * changes in a reviewed commit. The other locks are MESSAGE_PROVIDER, MESSAGES_LIVE, complete secrets and, outside production,
 * a list of allowed recipients.
 */
export const REAL_MESSAGES_APPROVED: boolean = false

/** Null means that nothing may be sent and messages wait. An incomplete setup never turns into "sent". */
export function messageProvider(env: Env, approved = REAL_MESSAGES_APPROVED): MessageProvider | null {
  if (!env.MESSAGE_PROVIDER || env.MESSAGE_PROVIDER === 'mock') return new MockMessageProvider(env.DB)
  const refuse = (code: string) => {
    log('error', 'messages_not_configured', { code })
    return null
  }
  if (!approved) return refuse('not_approved')
  if (env.MESSAGE_PROVIDER !== 'live' || env.MESSAGES_LIVE !== 'true') return refuse('not_live')
  const sender = normalizeEmail(env.EMAIL_SENDER_ADDRESS ?? '')
  const email = env.BREVO_API_KEY && sender ? new BrevoCampaignProvider({ apiKey: env.BREVO_API_KEY, sender: { email: sender, name: env.EMAIL_SENDER_NAME || 'REVINZO' }, origin: env.PUBLIC_ORIGIN }) : undefined
  const { TWILIO_ACCOUNT_SID: accountSid, TWILIO_KEY_SID: keySid, TWILIO_KEY_SECRET: keySecret, TWILIO_SERVICE_SID: serviceSid } = env
  const sms = accountSid && keySid && keySecret && serviceSid ? new TwilioSmsProvider({ accountSid, keySid, keySecret, serviceSid }) : undefined
  if (!email && !sms) return refuse('incomplete')
  const allowed = env.APP_ENV === 'production' ? null : new Set((env.MESSAGE_ALLOWED_RECIPIENTS ?? '').split(',').map((a) => a.trim()).filter(Boolean))
  return new LiveProvider({ email, sms }, allowed)
}
