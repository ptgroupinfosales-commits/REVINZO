import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { CHANNELS, type Channel, type Language } from '../../shared/constants'
import { Button, Check, ErrorNotice, Load, Notice, TextArea, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { LanguagePicker } from '../components/LanguagePicker'

/** Opens in the language of the customer or business; the visitor can still change it. */
function useSuggestedLanguage(language: Language | undefined) {
  const { setLanguage } = useI18n()
  useEffect(() => {
    // The customer's language, not that of whoever uses this browser.
    if (language) void setLanguage(language, { remember: false })
  }, [language, setLanguage])
}

const PublicLayout = ({ name, children }: { name?: string; children: ReactNode }) => {
  const { language, setLanguage } = useI18n()
  return (
    <div className="public">
      <header>
        <strong>{name}</strong>
        <LanguagePicker value={language} onChange={(l) => void setLanguage(l)} />
      </header>
      <main>{children}</main>
      <footer>REVINZO by PT-GROUP</footer>
    </div>
  )
}

interface QrPageData {
  name: string
  language: Language
  headline: string
  description: string
  openingHours: string
  phone: string
  address: string
  website: string
  bookingUrl: string
  showCheckin: boolean
  consentText: Record<Language, string>
}

export function QrLandingPage() {
  const { code = '' } = useParams()
  const page = useApi<QrPageData>(`/public/qr/${encodeURIComponent(code)}`)
  const { t } = useI18n()
  const d = page.data
  return (
    <PublicLayout name={d?.name}>
      <Load {...page}>
        {(p) => (
          <div className="stack-lg">
            <div>
              <h1>{p.headline || t('qrPage.welcome', { business: p.name })}</h1>
              {p.description && <p className="pre">{p.description}</p>}
            </div>
            {p.bookingUrl && (
              <a className="btn btn-primary btn-wide" href={p.bookingUrl} target="_blank" rel="noopener noreferrer">
                {t('qrPage.book')}
              </a>
            )}
            {(p.openingHours || p.phone || p.address || p.website) && (
              <dl className="facts">
                {p.openingHours && (
                  <div>
                    <dt>{t('qrPage.hours')}</dt>
                    <dd className="pre">{p.openingHours}</dd>
                  </div>
                )}
                {p.address && (
                  <div>
                    <dt>{t('field.address')}</dt>
                    <dd className="pre">{p.address}</dd>
                  </div>
                )}
                {p.phone && (
                  <div>
                    <dt>{t('field.phone')}</dt>
                    <dd>
                      <a href={`tel:${p.phone.replace(/[^\d+]/g, '')}`}>{p.phone}</a>
                    </dd>
                  </div>
                )}
                {p.website && (
                  <div>
                    <dt>{t('field.website')}</dt>
                    <dd>
                      <a href={p.website} target="_blank" rel="noopener noreferrer">
                        {p.website.replace(/^https?:\/\//, '')}
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
            )}
            {p.showCheckin && <CheckinForm code={code} page={p} />}
            <OptOutForm code={code} />
          </div>
        )}
      </Load>
    </PublicLayout>
  )
}

function CheckinForm({ code, page }: { code: string; page: QrPageData }) {
  const { t, language } = useI18n()
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  if (done) return <Notice tone="good">{t('qrPage.checkedIn')}</Notice>
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void run(() =>
      api.post(`/public/qr/${encodeURIComponent(code)}/checkin`, {
        firstName: f.get('firstName'),
        lastName: f.get('lastName'),
        email: f.get('email'),
        phone: f.get('phone'),
        language,
        marketingChannels: f.getAll('channel'),
      }),
    ).then(setDone)
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>{t('qrPage.checkin')}</h2>
      <div className="cols">
        <TextField label={t('field.firstName')} name="firstName" autoComplete="given-name" maxLength={100} required />
        <TextField label={t('field.lastName')} name="lastName" autoComplete="family-name" maxLength={100} />
      </div>
      <TextField label={t('field.phone')} name="phone" type="tel" autoComplete="tel" error={error?.fields.phone} />
      <TextField label={t('field.email')} name="email" type="email" autoComplete="email" error={error?.fields.email} />
      <fieldset>
        <legend>{t('qrPage.stayInTouch')}</legend>
        <p className="hint">{page.consentText[language]}</p>
        {CHANNELS.map((c) => (
          <Check key={c} name="channel" value={c} label={t(`channel.${c}`)} />
        ))}
      </fieldset>
      <ErrorNotice error={error} />
      <Button type="submit" busy={busy}>
        {t('qrPage.checkin')}
      </Button>
    </form>
  )
}

function OptOutForm({ code }: { code: string }) {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  return (
    <details className="card">
      <summary>{t('qrPage.optOut')}</summary>
      {done ? (
        <Notice tone="good">{t('qrPage.optedOut')}</Notice>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const contact = new FormData(e.currentTarget).get('contact')
            void run(() => api.post(`/public/qr/${encodeURIComponent(code)}/opt-out`, { contact })).then(setDone)
          }}
        >
          <TextField label={t('qrPage.contact')} name="contact" error={error?.fields.contact} required />
          <ErrorNotice error={error} />
          <Button type="submit" variant="secondary" busy={busy}>
            {t('qrPage.optOutConfirm')}
          </Button>
        </form>
      )}
    </details>
  )
}

export function PreferencesPage() {
  const { token = '' } = useParams()
  const { t } = useI18n()
  const page = useApi<{ businessName: string; language: Language; channel: Channel; marketing: Partial<Record<Channel, boolean>> }>(`/public/preferences/${encodeURIComponent(token)}`)
  const [saved, setSaved] = useState<{ pending: Channel[]; blocked: Channel[] } | null>(null)
  const { busy, error, run } = useAction()
  useSuggestedLanguage(page.data?.language)
  return (
    <PublicLayout name={page.data?.businessName}>
      <Load {...page}>
        {(p) => {
          const save = (marketing: Partial<Record<Channel, boolean>>) =>
            void run(async () => {
              setSaved(await api.post<{ pending: Channel[]; blocked: Channel[] }>('/public/preferences', { token, marketing }))
              page.reload()
            })
          const channels = Object.entries(p.marketing) as [Channel, boolean][]
          return (
            <div className="stack-lg">
              <h1>{t('prefs.title')}</h1>
              <p>{t('prefs.body', { business: p.businessName })}</p>
              {channels.some(([, on]) => on) ? (
                <Button busy={busy} onClick={() => save(Object.fromEntries(channels.map(([c]) => [c, false])))}>
                  {t('prefs.unsubscribe')}
                </Button>
              ) : (
                <Notice tone="good">{t('prefs.none')}</Notice>
              )}
              <form
                className="card stack"
                onSubmit={(e) => {
                  e.preventDefault()
                  const on = new FormData(e.currentTarget).getAll('channel')
                  save(Object.fromEntries(channels.map(([c]) => [c, on.includes(c)])))
                }}
              >
                <h2>{t('prefs.perChannel')}</h2>
                {channels.map(([c, on]) => (
                  <Check key={`${c}${on}`} name="channel" value={c} defaultChecked={on} label={t(`channel.${c}`)} />
                ))}
                <Button type="submit" variant="secondary" busy={busy}>
                  {t('common.save')}
                </Button>
              </form>
              <ErrorNotice error={error} />
              {saved && !busy && (
                <>
                  <Notice tone="good">{t('common.saved')}</Notice>
                  {saved.pending.length > 0 && <Notice tone="warn">{t('prefs.pending')}</Notice>}
                  {saved.blocked.length > 0 && <Notice tone="warn">{t('prefs.blocked', { channels: saved.blocked.map((c) => t(`channel.${c}`)).join(', ') })}</Notice>}
                </>
              )}
            </div>
          )
        }}
      </Load>
    </PublicLayout>
  )
}

/** The link in the confirmation email. Opening it changes nothing; the button does. */
export function ConsentPage() {
  const { token = '' } = useParams()
  const { t } = useI18n()
  const page = useApi<{ businessName: string; language: Language }>(`/public/consent/${encodeURIComponent(token)}`)
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  useSuggestedLanguage(page.data?.language)
  return (
    <PublicLayout name={page.data?.businessName}>
      <Load {...page}>
        {(p) =>
          done ? (
            <Notice tone="good">{t('confirmConsent.done')}</Notice>
          ) : (
            <div className="stack-lg">
              <h1>{t('confirmConsent.title', { business: p.businessName })}</h1>
              <p>{t('confirmConsent.body')}</p>
              <ErrorNotice error={error} />
              <Button busy={busy} onClick={() => void run(() => api.post('/public/consent', { token })).then(setDone)}>
                {t('confirmConsent.yes')}
              </Button>
            </div>
          )
        }
      </Load>
    </PublicLayout>
  )
}

export function FeedbackPage() {
  const { token = '' } = useParams()
  const { t } = useI18n()
  const page = useApi<{ businessName: string; language: Language; answered: boolean }>(`/public/feedback/${encodeURIComponent(token)}`)
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  useSuggestedLanguage(page.data?.language)
  return (
    <PublicLayout name={page.data?.businessName}>
      <Load {...page}>
        {(p) =>
          done || p.answered ? (
            <Notice tone="good">{t('feedbackPage.thanks')}</Notice>
          ) : (
            <form
              className="stack-lg"
              onSubmit={(e) => {
                e.preventDefault()
                const f = new FormData(e.currentTarget)
                void run(() => api.post('/public/feedback', { token, rating: Number(f.get('rating')), comment: f.get('comment') })).then(setDone)
              }}
            >
              <div>
                <h1>{t('feedbackPage.title')}</h1>
                <p>{t('feedbackPage.private', { business: p.businessName })}</p>
              </div>
              <fieldset className="rating">
                <legend>{t('feedbackPage.rating')}</legend>
                {[1, 2, 3, 4, 5].map((n) => (
                  <label key={n}>
                    <input type="radio" name="rating" value={n} required />
                    <span>{n}</span>
                  </label>
                ))}
              </fieldset>
              <TextArea label={t('feedbackPage.comment')} name="comment" maxLength={2000} />
              <ErrorNotice error={error} />
              <Button type="submit" busy={busy}>
                {t('feedbackPage.send')}
              </Button>
            </form>
          )
        }
      </Load>
    </PublicLayout>
  )
}
