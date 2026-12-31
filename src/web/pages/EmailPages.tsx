import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { ADMIN_PASSWORD_MIN } from '../../shared/constants'
import { CodeField, needsCode } from '../components/security'
import { Mailbox, MailboxHint } from '../components/email'
import { Button, ButtonLink, ErrorNotice, Notice, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { AuthLayout } from './AuthPages'

const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
}
const Done = ({ children, to = '/login' }: { children: ReactNode; to?: string }) => {
  const { t } = useI18n()
  return (
    <div className="stack">
      <Notice tone="good">{children}</Notice>
      <ButtonLink to={to}>{t(to === '/login' ? 'auth.signIn' : 'common.home')}</ButtonLink>
    </div>
  )
}
const BackToSignIn = () => {
  const { t } = useI18n()
  return (
    <p>
      <Link to="/login">{t('auth.backToSignIn')}</Link>
    </p>
  )
}

export function ConfirmSignupPage() {
  const { token = '' } = useParams()
  const { t } = useI18n()
  const { refresh } = useSession()
  const navigate = useNavigate()
  const { busy, error, run } = useAction()
  return (
    <AuthLayout title={t('confirmSignup.title')}>
      <form
        className="stack"
        onSubmit={(e) => {
          const { password } = values(e)
          void run(async () => {
            await api.post('/auth/signup/confirm', { token, password })
            await refresh()
            await navigate('/onboarding')
          })
        }}
      >
        <p>{t('confirmSignup.body')}</p>
        <TextField label={t('field.password')} name="password" type="password" autoComplete="current-password" required />
        <ErrorNotice error={error} />
        <Button type="submit" busy={busy}>
          {t('auth.createBusiness')}
        </Button>
        <BackToSignIn />
      </form>
    </AuthLayout>
  )
}

export function ForgotPasswordPage() {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  const [sent, setSent] = useState(false)
  return (
    <AuthLayout title={t('forgot.title')}>
      {sent ? (
        <div className="stack">
          <Notice tone="good">{t('forgot.sent')}</Notice>
          <MailboxHint />
          <BackToSignIn />
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            const { email } = values(e)
            void run(() => api.post('/auth/password/forgot', { email })).then(setSent)
          }}
        >
          <p>{t('forgot.body')}</p>
          <TextField label={t('field.email')} name="email" type="email" autoComplete="username" error={error?.fields.email} required />
          <ErrorNotice error={error} />
          <Button type="submit" busy={busy}>
            {t('forgot.send')}
          </Button>
          <BackToSignIn />
        </form>
      )}
    </AuthLayout>
  )
}

export function ResetPasswordPage() {
  const { token = '' } = useParams()
  const { t } = useI18n()
  const { refresh } = useSession()
  const { busy, error, run } = useAction()
  const [askCode, setAskCode] = useState(false)
  const [done, setDone] = useState(false)
  if (!askCode && needsCode(error)) setAskCode(true)
  return (
    <AuthLayout title={t('reset.title')}>
      {done ? (
        <Done>{t('reset.done')}</Done>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            const { password, code } = values(e)
            void run(async () => {
              await api.post('/auth/password/reset', { token, password, code })
              // Every session has ended, this one included.
              await refresh()
            }).then(setDone)
          }}
        >
          <p>{t('reset.body')}</p>
          <TextField label={t('reset.new')} name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} hint={t('auth.passwordHint')} error={error?.fields.password} required />
          {askCode && <CodeField error={error} />}
          <ErrorNotice error={error?.code === 'code_required' ? null : error} />
          <Button type="submit" busy={busy}>
            {t('common.save')}
          </Button>
          <BackToSignIn />
        </form>
      )}
    </AuthLayout>
  )
}

/** The link comes from the person who runs the database. Its secret stands after the # and is sent only with the form. */
export function AdminSetupPage() {
  const { t, language } = useI18n()
  const { refresh } = useSession()
  const navigate = useNavigate()
  const { busy, error, run } = useAction()
  const token = useLocation().hash.slice(1)
  if (!token) {
    return (
      <AuthLayout title={t('adminSetup.title')}>
        <Notice tone="warn">{t('error.link_invalid')}</Notice>
        <BackToSignIn />
      </AuthLayout>
    )
  }
  return (
    <AuthLayout title={t('adminSetup.title')}>
      <form
        className="stack"
        onSubmit={(e) => {
          const { name, email, password } = values(e)
          void run(async () => {
            await api.post('/auth/admin-setup', { token, name, email, password, language })
            await refresh()
            await navigate('/platform', { replace: true })
          })
        }}
      >
        <p>{t('adminSetup.body')}</p>
        <TextField label={t('field.yourName')} name="name" autoComplete="name" maxLength={100} required />
        <TextField label={t('field.email')} name="email" type="email" autoComplete="username" error={error?.fields.email} required />
        <TextField label={t('field.password')} name="password" type="password" autoComplete="new-password" minLength={ADMIN_PASSWORD_MIN} maxLength={200} hint={t('adminSetup.passwordHint')} required />
        <ErrorNotice error={error} />
        <Button type="submit" busy={busy}>
          {t('adminSetup.create')}
        </Button>
      </form>
    </AuthLayout>
  )
}

export function VerifyEmailPage() {
  const { token = '' } = useParams()
  const { t } = useI18n()
  const { me, refresh } = useSession()
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  return (
    <AuthLayout title={t('verify.title')}>
      {done || me?.user.emailVerified ? (
        <Done to="/">{t('verify.done')}</Done>
      ) : me ? (
        <div className="stack">
          <p>{t('verify.body', { email: me.user.email })}</p>
          <ErrorNotice error={error} />
          <Button
            busy={busy}
            onClick={() =>
              void run(async () => {
                await api.post('/auth/email/confirm', { token })
                await refresh()
              }).then(setDone)
            }
          >
            {t('verify.confirm')}
          </Button>
        </div>
      ) : (
        <div className="stack">
          <p>{t('verify.signInFirst')}</p>
          <ButtonLink to="/login">{t('auth.signIn')}</ButtonLink>
        </div>
      )}
    </AuthLayout>
  )
}

/** Step one: no phone and no recovery codes. */
export function LostCodePage() {
  const { t, dateTime } = useI18n()
  const { busy, error, run } = useAction()
  const [validFrom, setValidFrom] = useState<string | null>(null)
  return (
    <AuthLayout title={t('lostCode.title')}>
      {validFrom ? (
        <div className="stack">
          <Notice tone="good">{t('lostCode.sent', { date: dateTime(validFrom) })}</Notice>
          <MailboxHint />
          <BackToSignIn />
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            const { email, password } = values(e)
            void run(async () => setValidFrom((await api.post<{ validFrom: string }>('/auth/recovery/start', { email, password })).validFrom))
          }}
        >
          <p>{t('lostCode.body')}</p>
          <TextField label={t('field.email')} name="email" type="email" autoComplete="username" required />
          <TextField label={t('field.password')} name="password" type="password" autoComplete="current-password" required />
          <ErrorNotice error={error} />
          <Button type="submit" busy={busy}>
            {t('forgot.send')}
          </Button>
          <BackToSignIn />
        </form>
      )}
    </AuthLayout>
  )
}

/** Step two: from the email, after the waiting time. */
export function RecoverPage() {
  const { token = '' } = useParams()
  const { t } = useI18n()
  const { refresh } = useSession()
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  return (
    <AuthLayout title={t('recover.title')}>
      {done ? (
        <Done>{t('recover.done')}</Done>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            const { password } = values(e)
            void run(async () => {
              await api.post('/auth/recovery/finish', { token, password })
              await refresh()
            }).then(setDone)
          }}
        >
          <p>{t('recover.body')}</p>
          <TextField label={t('field.password')} name="password" type="password" autoComplete="current-password" required />
          <ErrorNotice error={error} />
          <Button type="submit" busy={busy}>
            {t('twoStep.turnOff')}
          </Button>
          <BackToSignIn />
        </form>
      )}
    </AuthLayout>
  )
}

/** Only answers on the developer's own computer. */
export function MailboxPage() {
  const { t } = useI18n()
  return (
    <AuthLayout title={t('mailbox.title')}>
      <Mailbox path="/dev/mailbox" />
      <BackToSignIn />
    </AuthLayout>
  )
}

/** Shown instead of the app until a tester has entered the code for TEST. */
export function TestAccessPage() {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  return (
    <AuthLayout title={t('testAccess.title')}>
      <form
        className="stack"
        onSubmit={(e) => {
          const { code } = values(e)
          void run(async () => {
            await api.post('/test-access', { code })
            location.reload()
          })
        }}
      >
        <p>{t('testAccess.body')}</p>
        <TextField label={t('testAccess.code')} name="code" type="password" autoComplete="off" required />
        <ErrorNotice error={error} />
        <Button type="submit" busy={busy}>
          {t('common.next')}
        </Button>
      </form>
    </AuthLayout>
  )
}
