import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Button, ErrorNotice, Load, Notice } from './ui'

type Config = { email: 'simulated' | 'sandbox' | 'live' | 'off'; mailbox: boolean; ownMail: boolean }

/** Says so when no real email leaves, so nobody waits for one. `own` shows the simulated message to the person it is for. */
export function MailboxHint({ own }: { own?: string }) {
  const { t } = useI18n()
  const { data } = useApi<Config>('/config')
  if (data?.ownMail && own) {
    return (
      <>
        <Notice tone="warn">{t('mailbox.simulated')}</Notice>
        <Mailbox path={own} />
      </>
    )
  }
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
  const waiting = mails.data?.emails.length === 0
  const { reload } = mails
  // The message is written a moment after the answer.
  useEffect(() => {
    if (!waiting) return
    const id = setInterval(reload, 2000)
    return () => clearInterval(id)
  }, [waiting, reload])
  return (
    <div className="stack">
      <p className="hint">
        {t('mailbox.hint')}{' '}
        <button type="button" className="link" onClick={mails.reload}>
          {t('common.refresh')}
        </button>
      </p>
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
  const { data: config } = useApi<Config>('/config')
  const [sent, setSent] = useState(0)
  const [failed, setFailed] = useState(false)
  if (!me || me.user.emailVerified) return null
  return (
    <>
      <Notice
        tone="warn"
        action={
          <Button variant="secondary" busy={busy} onClick={() => void run(async () => setFailed(!(await api.post<{ sent: boolean }>('/auth/email/send')).sent)).then((ok) => ok && setSent((n) => n + 1))}>
            {t('verify.resend')}
          </Button>
        }
      >
        {t('verify.notice')}
      </Notice>
      {config?.ownMail && (
        <details open={sent > 0}>
          <summary>{t('mailbox.open')}</summary>
          <Mailbox key={sent} path="/auth/email/mails" />
        </details>
      )}
      {failed && <Notice tone="bad">{t('verify.notSent')}</Notice>}
      <ErrorNotice error={error} />
    </>
  )
}
