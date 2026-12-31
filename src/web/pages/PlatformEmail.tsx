import { useState } from 'react'
import { EMAIL_STATUSES, type EmailCheck, type EmailStatus, type SystemEmailKind } from '../../shared/system-emails'
import { Badge, Button, Card, ErrorNotice, Load, Notice, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'

interface Entry {
  id: string
  kind: SystemEmailKind
  status: EmailStatus
  code: string | null
  createdAt: string
}
interface Overview {
  mode: 'simulated' | 'sandbox' | 'live' | 'off'
  approved: boolean
  day: { account: number; consent: number }
  limits: { account: number; consent: number }
  week: Partial<Record<EmailStatus, number>>
  problems: Entry[]
  blocked: number
}
const tone = (s: EmailStatus) => (s === 'delivered' ? 'good' : s === 'delayed' ? 'warn' : s === 'accepted' || s === 'sending' ? 'neutral' : 'bad')

export function PlatformEmail() {
  const { t, number } = useI18n()
  const data = useApi<Overview>('/platform/email')
  return (
    <Load {...data}>
      {(d) => (
        <div className="stack-lg">
          <Card title={t('platform.email')}>
            <p>{t(`platform.email.${d.mode}`)}</p>
            {!d.approved && <Notice>{t('emails.locked')}</Notice>}
            <p>{t('emails.day.account', { used: number(d.day.account), max: number(d.limits.account) })}</p>
            <p>{t('emails.day.consent', { used: number(d.day.consent), max: number(d.limits.consent) })}</p>
            <p className="hint">{t('emails.dayHint')}</p>
          </Card>
          <Card title={t('emails.week')}>
            {Object.keys(d.week).length === 0 && <p>{t('emails.weekNone')}</p>}
            <ul className="rows">
              {EMAIL_STATUSES.filter((s) => d.week[s]).map((s) => (
                <li key={s}>
                  <span>{t(`emails.status.${s}`)}</span>
                  <strong>{number(d.week[s]!)}</strong>
                </li>
              ))}
            </ul>
            <h3>{t('emails.problems')}</h3>
            {d.problems.length === 0 ? <p>{t('emails.problemsNone')}</p> : <Entries entries={d.problems} />}
          </Card>
          <Address blocked={d.blocked} onChange={data.reload} />
          <Setup />
        </div>
      )}
    </Load>
  )
}

function Entries({ entries }: { entries: Entry[] }) {
  const { t, tx, dateTime } = useI18n()
  return (
    <ul className="rows">
      {entries.map((e) => (
        <li key={e.id}>
          <span>
            {t(`emails.kind.${e.kind}`)}
            <small>
              {dateTime(e.createdAt)}
              {e.code && ` · ${tx(`emails.code.${e.code}`, e.code)}`}
            </small>
          </span>
          <Badge tone={tone(e.status)}>{t(`emails.status.${e.status}`)}</Badge>
        </li>
      ))}
    </ul>
  )
}

function Address({ blocked, onChange }: { blocked: number; onChange: () => void }) {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  const [email, setEmail] = useState('')
  const [found, setFound] = useState<{ emails: Entry[]; blocked: 'address_bounced' | 'address_complained' | null } | null>(null)
  const look = async () => setFound(await api.post('/platform/email/address', { email }))
  return (
    <Card title={t('emails.address')}>
      <p className="hint">
        {t('emails.addressHint')} {t('emails.blockedCount', { n: blocked })}
      </p>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(look)
        }}
      >
        <TextField
          label={t('field.email')}
          type="email"
          value={email}
          error={error?.fields.email}
          required
          onChange={(e) => {
            setEmail(e.target.value)
            setFound(null)
          }}
        />
        <Button type="submit" variant="secondary" busy={busy}>
          {t('emails.look')}
        </Button>
      </form>
      <ErrorNotice error={error} />
      {found?.blocked && (
        <Notice
          tone="warn"
          action={
            <Button
              variant="secondary"
              busy={busy}
              onClick={() =>
                void run(async () => {
                  await api.post('/platform/email/address/unblock', { email })
                  await look()
                  onChange()
                })
              }
            >
              {t('emails.unblock')}
            </Button>
          }
        >
          {t(`emails.${found.blocked}`)}
        </Notice>
      )}
      {found && (found.emails.length === 0 ? <p>{t('emails.addressNone')}</p> : <Entries entries={found.emails} />)}
    </Card>
  )
}

/** Works before Brevo is switched on, so everything can be right by then. */
function Setup() {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  const [checks, setChecks] = useState<EmailCheck[] | null>(null)
  const check = async () => setChecks((await api.post<{ checks: EmailCheck[] }>('/platform/email/check')).checks)
  const webhook = checks?.find((c) => c.key === 'webhook')?.state
  return (
    <Card title={t('emails.setup')}>
      <p className="hint">{t('emails.setupHint')}</p>
      {checks && (
        <ul className="rows">
          {checks.map((c) => (
            <li key={c.key}>
              <span>
                {t(`emails.check.${c.key}`)}
                {c.state !== 'ok' && <small>{t(`emails.fix.${c.key}`)}</small>}
              </span>
              <Badge tone={c.state === 'ok' ? 'good' : c.state === 'unknown' ? 'warn' : 'bad'}>{t(`emails.state.${c.state}`)}</Badge>
            </li>
          ))}
        </ul>
      )}
      <ErrorNotice error={error} />
      <div className="actions">
        <Button busy={busy} variant="secondary" onClick={() => void run(check)}>
          {t('emails.checkNow')}
        </Button>
        {(webhook === 'missing' || webhook === 'outdated') && (
          <Button
            busy={busy}
            onClick={() =>
              void run(async () => {
                await api.post('/platform/email/connect')
                await check()
              })
            }
          >
            {t('emails.connect')}
          </Button>
        )}
      </div>
    </Card>
  )
}
