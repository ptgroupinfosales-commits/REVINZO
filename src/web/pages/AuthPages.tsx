import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { BUSINESS_TYPES, COUNTRY_CODES, LANGUAGES } from '../../shared/constants'
import { LanguagePicker } from '../components/LanguagePicker'
import { Logo } from '../components/Shell'
import { CodeField, needsCode } from '../components/security'
import { MailboxHint } from '../components/email'
import { Button, ErrorNotice, Load, Notice, SelectField, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { chosenLanguage, LANGUAGE_NAMES, useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'

export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  const { language, setLanguage, t } = useI18n()
  return (
    <div className="auth">
      <header className="auth-brand">
        <Logo />
        <p>{t('brand.tagline')}</p>
        <small>REVINZO by PT-GROUP</small>
      </header>
      <main className="auth-form">
        <LanguagePicker
          value={language}
          onChange={(l) => {
            chosenLanguage.set(l)
            void setLanguage(l)
          }}
        />
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  )
}

const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
}

export function LoginPage() {
  const { t } = useI18n()
  const { refresh } = useSession()
  const { busy, error, run } = useAction()
  const [askCode, setAskCode] = useState(false)
  if (!askCode && needsCode(error)) setAskCode(true)
  return (
    <AuthLayout title={t('auth.signIn')}>
      <form
        className="stack"
        onSubmit={(e) => {
          const { email, password, code } = form(e)
          void run(async () => {
            await api.post('/auth/login', { email, password, code })
            await refresh()
          })
        }}
      >
        <TextField label={t('field.email')} name="email" type="email" autoComplete="username" required />
        <TextField label={t('field.password')} name="password" type="password" autoComplete="current-password" required />
        {askCode && <CodeField error={error} />}
        {/* Asking for the code is a next step, not a mistake. */}
        <ErrorNotice error={error?.code === 'code_required' ? null : error} />
        <Button type="submit" busy={busy}>
          {t('auth.signIn')}
        </Button>
        <p>
          <Link to="/forgot-password">{t('auth.forgot')}</Link>
        </p>
        {askCode && (
          <p>
            <Link to="/lost-code">{t('auth.lostCode')}</Link>
          </p>
        )}
        <p>
          {t('auth.noAccount')} <Link to="/signup">{t('auth.signUp')}</Link>
        </p>
      </form>
    </AuthLayout>
  )
}

export function SignupPage() {
  const { t, language } = useI18n()
  const { busy, error, run } = useAction()
  const [sent, setSent] = useState(false)
  const [params] = useSearchParams()
  const code = params.get('reseller')
  const reseller = useApi<{ name: string }>(code ? `/auth/reseller/${encodeURIComponent(code)}` : null)
  const names = new Intl.DisplayNames(language, { type: 'region' })
  if (sent) {
    return (
      <AuthLayout title={t('signup.check')}>
        <div className="stack">
          <Notice tone="good">{t('signup.sent')}</Notice>
          <p>{t('signup.sentHint')}</p>
          <MailboxHint own="/auth/signup/mails" />
        </div>
      </AuthLayout>
    )
  }
  return (
    <AuthLayout title={t('auth.signUp')}>
      <form
        className="stack"
        onSubmit={(e) => {
          const f = form(e)
          void run(async () => {
            await api.post('/auth/signup', {
              userName: f.userName,
              email: f.email,
              password: f.password,
              language,
              // An unknown link stops nobody from signing up.
              ...(reseller.data ? { resellerCode: code } : {}),
              business: { name: f.business, businessType: f.type, country: f.country, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Amsterdam', defaultLanguage: f.defaultLanguage },
            })
          }).then(setSent)
        }}
      >
        {reseller.data && <Notice>{t('reseller.signup', { name: reseller.data.name })}</Notice>}
        <TextField label={t('field.businessName')} name="business" autoComplete="organization" maxLength={100} required />
        <div className="cols">
          <SelectField label={t('field.businessType')} name="type">
            {BUSINESS_TYPES.map((b) => (
              <option key={b} value={b}>
                {t(`businessType.${b}`)}
              </option>
            ))}
          </SelectField>
          <SelectField label={t('field.country')} name="country">
            {COUNTRY_CODES.map((c) => (
              <option key={c} value={c}>
                {names.of(c)}
              </option>
            ))}
          </SelectField>
        </div>
        <SelectField label={t('field.customerLanguage')} name="defaultLanguage" defaultValue={language}>
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_NAMES[l]}
            </option>
          ))}
        </SelectField>
        <TextField label={t('field.yourName')} name="userName" autoComplete="name" maxLength={100} required />
        <TextField label={t('field.email')} name="email" type="email" autoComplete="username" error={error?.fields.email} required />
        <TextField label={t('field.password')} name="password" type="password" autoComplete="new-password" minLength={10} hint={t('auth.passwordHint')} required />
        <ErrorNotice error={error} />
        <Button type="submit" busy={busy}>
          {t('auth.createBusiness')}
        </Button>
        <p>
          {t('auth.haveAccount')} <Link to="/login">{t('auth.signIn')}</Link>
        </p>
      </form>
    </AuthLayout>
  )
}

export function InvitePage() {
  const { token = '' } = useParams()
  const { t, language } = useI18n()
  const { refresh } = useSession()
  const navigate = useNavigate()
  const invitation = useApi<{ email: string; role: 'owner' | 'manager' | 'staff'; businessName: string; hasAccount: boolean }>(`/auth/invitations/${encodeURIComponent(token)}`)
  const { busy, error, run } = useAction()
  const [askCode, setAskCode] = useState(false)
  if (!askCode && needsCode(error)) setAskCode(true)
  return (
    <AuthLayout title={t('invite.title')}>
      <Load {...invitation}>
        {(inv) => (
          <form
            className="stack"
            onSubmit={(e) => {
              const { name, password, code } = form(e)
              void run(async () => {
                await api.post('/auth/invitations/accept', { token, name, password, language, code })
                await refresh()
                await navigate('/')
              })
            }}
          >
            <p>{t('invite.body', { business: inv.businessName, role: t(`role.${inv.role}`) })}</p>
            <TextField label={t('field.email')} value={inv.email} autoComplete="username" readOnly />
            {!inv.hasAccount && <TextField label={t('field.yourName')} name="name" autoComplete="name" maxLength={100} required />}
            <TextField
              label={t('field.password')}
              name="password"
              type="password"
              autoComplete={inv.hasAccount ? 'current-password' : 'new-password'}
              minLength={inv.hasAccount ? undefined : 10}
              hint={t(inv.hasAccount ? 'invite.existing' : 'auth.passwordHint')}
              required
            />
            {askCode && <CodeField error={error} />}
            <ErrorNotice error={error?.code === 'code_required' ? null : error} />
            <Button type="submit" busy={busy}>
              {t('invite.accept')}
            </Button>
          </form>
        )}
      </Load>
    </AuthLayout>
  )
}
