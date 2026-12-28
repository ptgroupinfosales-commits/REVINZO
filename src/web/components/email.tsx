import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Button, ErrorNotice, Load, Notice } from './ui'

/** Says so when no real email leaves, so nobody waits for one. */
export function MailboxHint() {
  const { t } = useI18n()
  const { data } = useApi<{ email: 'simulated' | 'sandbox' | 'live' | 'off'; mailbox: boolean }>('/config')
  if (!data || data.email === 'live') return null
  return (
    <Notice tone="warn">
      {t(data.email === 'off' ? 'mailbox.off' : 'mailbox.simulated')}
      {data.mailbox && (
        <>
          {' '}
          <Link to="/mailbox">{t('mailbox.open')}</Link>
        </>
      )}
    </Notice>
  )
}

/** Turns our own links in a plain text into real ones. */
function withLinks(text: string): ReactNode[] {
  return text.split(/(https?:\/\/\S+)/).map((part, i) => {
    if (i % 2 === 0) return part
    const url = new URL(part)
    return url.origin === location.origin ? (
      <Link key={i} to={url.pathname}>
        {part}
      </Link>
    ) : (
      part
    )
  })
}

export function Mailbox({ path }: { path: string }) {
  const { t, dateTime } = useI18n()
  const mails = useApi<{ emails: { id: string; recipient: string; subject: string; body: string; createdAt: string }[] }>(path)
  return (
    <div className="stack">
      <p className="hint">{t('mailbox.hint')}</p>
      <Load {...mails}>
        {(d) =>
          d.emails.length === 0 ? (
            <p>{t('mailbox.empty')}</p>
          ) : (
            <ul className="rows">
              {d.emails.map((m) => (
                <li key={m.id}>
                  <details>
                    <summary>
                      {m.subject}
                      <small>
                        {' '}
                        {m.recipient} · {dateTime(m.createdAt)}
                      </small>
                    </summary>
                    <p className="pre wrap">{withLinks(m.body)}</p>
                  </details>
                </li>
              ))}
            </ul>
          )
        }
      </Load>
    </div>
  )
}

/** For people who came through an invitation. */
export function VerifyNotice() {
  const { t } = useI18n()
  const { me } = useSession()
  const { busy, error, run } = useAction()
  if (!me || me.user.emailVerified) return null
  return (
    <>
      <Notice
        tone="warn"
        action={
          <Button variant="secondary" busy={busy} onClick={() => void run(() => api.post('/auth/email/send'))}>
            {t('verify.resend')}
          </Button>
        }
      >
        {t('verify.notice')}
      </Notice>
      <ErrorNotice error={error} />
    </>
  )
}
