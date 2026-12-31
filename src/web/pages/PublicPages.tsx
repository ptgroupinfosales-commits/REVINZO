import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { CHANNELS, DAY_PARTS, type Channel, type DayPart, type Language } from '../../shared/constants'
import { Badge, Button, Check, ErrorNotice, Load, Notice, SelectField, TextArea, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { CopyLink } from '../components/CopyLink'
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
  referralPoints: number
  consentText: Record<Language, string>
}

export function QrLandingPage() {
  const { code = '' } = useParams()
  const [params] = useSearchParams()
  const referral = params.get('r')
  const page = useApi<QrPageData>(`/public/qr/${encodeURIComponent(code)}${referral ? `?r=${encodeURIComponent(referral)}` : ''}`)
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
            {p.referralPoints > 0 && p.showCheckin && <Notice tone="good">{t('qrPage.invited', { n: p.referralPoints })}</Notice>}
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
            {p.showCheckin && <CheckinForm code={code} page={p} referral={referral} />}
            <OptOutForm code={code} />
          </div>
        )}
      </Load>
    </PublicLayout>
  )
}

function CheckinForm({ code, page, referral }: { code: string; page: QrPageData; referral: string | null }) {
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
        // A mangled link should not keep anyone from checking in.
        referralCode: referral?.slice(0, 20) ?? null,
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
  const page = useApi<{ businessName: string; language: Language; answered: boolean; reviewUrl: string }>(`/public/feedback/${encodeURIComponent(token)}`)
  const { busy, error, run } = useAction()
  const [done, setDone] = useState<{ reviewUrl: string } | null>(null)
  useSuggestedLanguage(page.data?.language)
  return (
    <PublicLayout name={page.data?.businessName}>
      <Load {...page}>
        {(p) =>
          done || p.answered ? (
            <div className="stack-lg">
              <Notice tone="good">{t('feedbackPage.thanks')}</Notice>
              {(done ?? p).reviewUrl && (
                <>
                  <p>{t('feedbackPage.review')}</p>
                  <a className="btn btn-secondary btn-wide" href={(done ?? p).reviewUrl} target="_blank" rel="noopener noreferrer">
                    {t('feedbackPage.reviewLink')}
                  </a>
                </>
              )}
            </div>
          ) : (
            <form
              className="stack-lg"
              onSubmit={(e) => {
                e.preventDefault()
                const f = new FormData(e.currentTarget)
                void run(async () => setDone(await api.post<{ reviewUrl: string }>('/public/feedback', { token, rating: Number(f.get('rating')), comment: f.get('comment') })))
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

interface CardData {
  businessName: string
  language: Language
  firstName: string
  balance: number
  expiresAt: string | null
  pointsPerVisit: number
  rewards: { name: string; points: number }[]
  bookingUrl: string
  /** The link of this card also opens the form to ask for a day. */
  takesRequests: boolean
  referralPoints: number
  referralUrl: string | null
}

interface BookingRequest {
  day: string
  part: DayPart
  serviceId: string | null
  note: string
}
interface BookingPageData {
  businessName: string
  language: Language
  /** False when the business no longer takes requests here. */
  open: boolean
  firstDay: string
  lastDay: string
  services: { id: string; name: string }[]
  request: BookingRequest | null
  phone: string
  bookingUrl: string
}

/** A wish for a day, not a booking: the page says so before and after sending. */
export function BookingRequestPage() {
  const { token = '' } = useParams()
  const { t, date } = useI18n()
  const page = useApi<BookingPageData>(`/public/booking/${encodeURIComponent(token)}`)
  const { busy, error, run } = useAction()
  const [editing, setEditing] = useState(false)
  const [withdrawn, setWithdrawn] = useState(false)
  useSuggestedLanguage(page.data?.language)
  return (
    <PublicLayout name={page.data?.businessName}>
      <Load {...page}>
        {(p) => {
          const service = p.services.find((s) => s.id === p.request?.serviceId)
          if (p.request && !editing) {
            return (
              <div className="stack-lg">
                <h1>{t('bookingPage.sent')}</h1>
                <section className="card stack">
                  <p>
                    <strong>{date(`${p.request.day}T12:00:00Z`, 'UTC')}</strong>, {t(`dayPart.${p.request.part}`).toLowerCase()}
                    {service && ` · ${service.name}`}
                  </p>
                  {p.request.note && <p className="pre">{p.request.note}</p>}
                </section>
                <Notice tone="warn">{t('bookingPage.notYet', { business: p.businessName })}</Notice>
                {p.phone && (
                  <a className="btn btn-secondary btn-wide" href={`tel:${p.phone.replace(/[^\d+]/g, '')}`}>
                    {t('field.phone')}: {p.phone}
                  </a>
                )}
                <ErrorNotice error={error} />
                <div className="actions">
                  {p.open && (
                    <Button variant="secondary" onClick={() => setEditing(true)}>
                      {t('bookingPage.change')}
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    busy={busy}
                    onClick={() =>
                      void run(() => api.post('/public/booking/withdraw', { token })).then((ok) => {
                        if (!ok) return
                        setWithdrawn(true)
                        page.reload()
                      })
                    }
                  >
                    {t('bookingPage.withdraw')}
                  </Button>
                </div>
              </div>
            )
          }
          if (!p.open) {
            return (
              <div className="stack-lg">
                <h1>{t('bookingPage.title')}</h1>
                {withdrawn && <Notice tone="good">{t('bookingPage.withdrawn')}</Notice>}
                {p.bookingUrl ? (
                  <a className="btn btn-primary btn-wide" href={p.bookingUrl} rel="noopener noreferrer">
                    {t('qrPage.book')}
                  </a>
                ) : (
                  <Notice>{t('bookingPage.closed', { business: p.businessName })}</Notice>
                )}
              </div>
            )
          }
          return (
            <form
              className="stack-lg"
              onSubmit={(e) => {
                e.preventDefault()
                const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
                void run(() => api.post('/public/booking', { token, day: f.day, part: f.part, serviceId: f.service || null, note: f.note })).then((ok) => {
                  if (!ok) return
                  setWithdrawn(false)
                  setEditing(false)
                  page.reload()
                })
              }}
            >
              <div>
                <h1>{t('bookingPage.title')}</h1>
                <p>{t('bookingPage.body', { business: p.businessName })}</p>
              </div>
              {withdrawn && <Notice tone="good">{t('bookingPage.withdrawn')}</Notice>}
              <TextField label={t('bookingPage.day')} name="day" type="date" min={p.firstDay} max={p.lastDay} defaultValue={p.request?.day} error={error?.fields.day} required />
              <SelectField label={t('bookingPage.part')} name="part" defaultValue={p.request?.part ?? 'any'}>
                {DAY_PARTS.map((part) => (
                  <option key={part} value={part}>
                    {t(`dayPart.${part}`)}
                  </option>
                ))}
              </SelectField>
              {p.services.length > 0 && (
                <SelectField label={t('field.service')} name="service" defaultValue={service?.id ?? ''}>
                  <option value="">{t('bookingPage.anyService')}</option>
                  {p.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </SelectField>
              )}
              <TextArea label={t('bookingPage.note')} name="note" maxLength={300} defaultValue={p.request?.note} />
              <ErrorNotice error={error} />
              <Button type="submit" busy={busy}>
                {t('bookingPage.send')}
              </Button>
            </form>
          )
        }}
      </Load>
    </PublicLayout>
  )
}

/** The personal loyalty card. Only shows; rewards are given at the desk. */
export function CardPage() {
  const { token = '' } = useParams()
  const { t, number, date } = useI18n()
  const page = useApi<CardData>(`/public/card/${encodeURIComponent(token)}`)
  useSuggestedLanguage(page.data?.language)
  return (
    <PublicLayout name={page.data?.businessName}>
      <Load {...page}>
        {(p) => (
          <div className="stack-lg">
            <section className="points-card">
              <h1>{t('cardPage.title', { name: p.firstName })}</h1>
              <p>
                <strong>{number(p.balance)}</strong> {t('loyalty.points')}
              </p>
              <small>{t('cardPage.perVisit', { n: p.pointsPerVisit })}</small>
              {p.expiresAt && <small>{t('loyalty.expires', { date: date(p.expiresAt) })}</small>}
            </section>
            {p.rewards.length > 0 && (
              <section className="card">
                <h2>{t('loyalty.rewards')}</h2>
                <ul className="rows">
                  {p.rewards.map((r, i) => (
                    <li key={i}>
                      <span>
                        {r.name}
                        <small>{t('loyalty.cost', { n: r.points })}</small>
                      </span>
                      {p.balance >= r.points ? <Badge tone="good">{t('cardPage.ready')}</Badge> : <small>{t('loyalty.missing', { n: r.points - p.balance })}</small>}
                    </li>
                  ))}
                </ul>
                <p className="hint">{t('cardPage.howTo')}</p>
              </section>
            )}
            {p.bookingUrl && (
              <a className="btn btn-primary btn-wide" href={p.bookingUrl} target="_blank" rel="noopener noreferrer">
                {t('qrPage.book')}
              </a>
            )}
            {p.takesRequests && (
              <Link className="btn btn-primary btn-wide" to={`/b/${token}`}>
                {t('bookingPage.ask')}
              </Link>
            )}
            {p.referralUrl && (
              <section className="card stack">
                <h2>{t('cardPage.invite')}</h2>
                <p>{t('cardPage.inviteBody', { n: p.referralPoints })}</p>
                <CopyLink label={t('loyalty.referralLink')} url={p.referralUrl} />
              </section>
            )}
            <p className="hint">{t('cardPage.private')}</p>
          </div>
        )}
      </Load>
    </PublicLayout>
  )
}
