import { lazy, useState, type ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { ADMIN_PASSWORD_MIN, BUSINESS_TYPES, CHANNELS, COUNTRY_CODES, LANGUAGES, ROLES, SYNC_MODES, type Channel, type Language, type Role, type SyncMode } from '../../shared/constants'
import { isBuilt } from '../../shared/modules'
import type { MessageKey } from '../../shared/i18n'
import type { Permission } from '../../shared/permissions'
import type { TenantSettings } from '../../shared/settings'
import { ServiceRow, FreshnessNotice } from '../components/shared'
import { CloseBusinessCard, ReauthDialog, SecurityCards } from '../components/security'
import { VerifyNotice } from '../components/email'
import { Logo, SignOut } from '../components/Shell'
import { Badge, Button, ButtonLink, Card, Check, Confirm, ErrorNotice, Load, Notice, PageHead, SelectField, TextArea, TextField } from '../components/ui'
import { BusinessSecurity } from './SecurityPage'
import { PlanSettings } from './PlanPage'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { LANGUAGE_NAMES, useI18n } from '../lib/i18n'
import { useBusiness, useSession } from '../lib/session'
import type { Catalog, ModuleInfo, SyncState } from '../lib/types'

const LabPage = lazy(() => import('./LabPage').then((m) => ({ default: m.LabPage })))

const SECTIONS: { key: string; label: MessageKey; permission?: Permission; page: () => ReactNode }[] = [
  { key: 'business', label: 'settings.business', permission: 'settings.write', page: () => <BusinessSettings /> },
  { key: 'services', label: 'settings.services', permission: 'catalog.write', page: () => <ServicesSettings /> },
  { key: 'messaging', label: 'settings.messaging', permission: 'settings.read', page: () => <MessagingSettings /> },
  { key: 'sync', label: 'settings.sync', permission: 'sync.read', page: () => <SyncSettings /> },
  { key: 'privacy', label: 'settings.privacy', permission: 'settings.write', page: () => <PrivacySettings /> },
  { key: 'team', label: 'settings.team', permission: 'team.manage', page: () => <TeamSettings /> },
  { key: 'security', label: 'settings.security', permission: 'audit.read', page: () => <BusinessSecurity /> },
  { key: 'plan', label: 'settings.plan', permission: 'settings.read', page: () => <PlanSettings /> },
  { key: 'modules', label: 'settings.modules', permission: 'settings.read', page: () => <ModulesSettings /> },
  { key: 'lab', label: 'settings.lab', permission: 'growth.read', page: () => <LabPage /> },
  { key: 'audit', label: 'settings.audit', permission: 'audit.read', page: () => <AuditSettings /> },
  { key: 'account', label: 'settings.account', page: () => <AccountSettings /> },
]

const GROUPS: { label: MessageKey; keys: string[] }[] = [
  { label: 'settings.group.business', keys: ['business', 'services', 'team', 'sync'] },
  { label: 'settings.group.messages', keys: ['messaging', 'privacy'] },
  { label: 'settings.group.security', keys: ['security', 'audit'] },
  { label: 'settings.group.plan', keys: ['plan', 'modules', 'lab'] },
  { label: 'settings.group.me', keys: ['account'] },
]

export function SettingsPage() {
  const { section } = useParams()
  const { t } = useI18n()
  const { me, can, has, business } = useBusiness()
  const visible = SECTIONS.filter((s) => (!s.permission || can(s.permission)) && (s.key !== 'sync' || has('sync')) && (s.key !== 'lab' || business.lab))
  const current = visible.find((s) => s.key === section)
  if (section && !current) return <Navigate to="/settings" replace />
  if (!current) {
    return (
      <>
        <PageHead title={t('nav.settings')} />
        <div className="settings-groups">
          {GROUPS.map((g) => {
            const items = g.keys.flatMap((k) => visible.find((s) => s.key === k) ?? [])
            return (
              items.length > 0 && (
                <section key={g.label}>
                  <h2 className="section-title">{t(g.label)}</h2>
                  <ul className="list">
                    {items.map((s) => (
                      <li key={s.key}>
                        <Link to={`/settings/${s.key}`}>
                          <strong>{t(s.label)}</strong>
                          <span aria-hidden="true">→</span>
                        </Link>
                      </li>
                    ))}
                    {g.label === 'settings.group.me' && me.reseller && (
                      <li>
                        <Link to="/reseller">
                          <strong>{t('reseller.title')}</strong>
                          <span aria-hidden="true">→</span>
                        </Link>
                      </li>
                    )}
                  </ul>
                </section>
              )
            )
          })}
        </div>
      </>
    )
  }
  return (
    <>
      <PageHead title={t(current.label)} back={{ to: '/settings', label: t('nav.settings') }} />
      {current.page()}
    </>
  )
}

/** Loads all settings, lets one section edit its part and saves the whole object. */
function SettingsForm({ children }: { children: (s: TenantSettings, set: (s: TenantSettings) => void, errors: Record<string, string>) => ReactNode }) {
  const data = useApi<{ settings: TenantSettings }>('/business/settings')
  return <Load {...data}>{(d) => <SettingsEditor initial={d.settings} children={children} />}</Load>
}
function SettingsEditor({ initial, children }: { initial: TenantSettings; children: (s: TenantSettings, set: (s: TenantSettings) => void, errors: Record<string, string>) => ReactNode }) {
  const { t } = useI18n()
  const { can, refresh } = useBusiness()
  const [settings, setSettings] = useState(initial)
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  const editable = can('settings.write')
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault()
        void run(async () => {
          await api.put('/business/settings', settings)
          await refresh()
        }).then(setSaved)
      }}
    >
      <fieldset disabled={!editable} className="stack">
        {children(
          settings,
          (s) => {
            setSaved(false)
            setSettings(s)
          },
          error?.fields ?? {},
        )}
      </fieldset>
      <ErrorNotice error={error} />
      {saved && <Notice tone="good">{t('common.saved')}</Notice>}
      {editable ? (
        <div className="actions">
          <Button type="submit" busy={busy}>
            {t('common.save')}
          </Button>
        </div>
      ) : (
        <p className="hint">{t('settings.ownerOnly')}</p>
      )}
    </form>
  )
}

const timezones = Intl.supportedValuesOf('timeZone')

function BusinessSettings() {
  const { t, language } = useI18n()
  const { business: b, refresh } = useBusiness()
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  const names = new Intl.DisplayNames(language, { type: 'region' })
  return (
    <div className="stack-lg">
      <form
        className="card stack"
        onChange={() => setSaved(false)}
        onSubmit={(e) => {
          e.preventDefault()
          const f = Object.fromEntries(new FormData(e.currentTarget))
          void run(async () => {
            await api.put('/business/profile', f)
            await refresh()
          }).then(setSaved)
        }}
      >
        <TextField label={t('field.businessName')} name="name" defaultValue={b.name} maxLength={100} required />
        <div className="cols">
          <SelectField label={t('field.businessType')} name="businessType" defaultValue={b.businessType}>
            {BUSINESS_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`businessType.${x}`)}
              </option>
            ))}
          </SelectField>
          <SelectField label={t('field.country')} name="country" defaultValue={b.country} hint={t('settings.countryHint')}>
            {COUNTRY_CODES.map((x) => (
              <option key={x} value={x}>
                {names.of(x)}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="cols">
          <SelectField label={t('field.timezone')} name="timezone" defaultValue={b.timezone}>
            {(timezones.includes(b.timezone) ? timezones : [b.timezone, ...timezones]).map((z) => (
              <option key={z}>{z}</option>
            ))}
          </SelectField>
          <SelectField label={t('field.customerLanguage')} name="defaultLanguage" defaultValue={b.defaultLanguage}>
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_NAMES[l]}
              </option>
            ))}
          </SelectField>
        </div>
        <ErrorNotice error={error} />
        {saved && <Notice tone="good">{t('common.saved')}</Notice>}
        <div className="actions">
          <Button type="submit" busy={busy}>
            {t('common.save')}
          </Button>
        </div>
      </form>
      <h2 className="section-title">{t('settings.contact')}</h2>
      <SettingsForm>
        {(s, set, errors) => {
          const contact = (change: Partial<TenantSettings['contact']>) => set({ ...s, contact: { ...s.contact, ...change } })
          return (
            <>
              <TextField label={t('settings.bookingUrl')} type="url" value={s.contact.bookingUrl} placeholder="https://" error={errors['contact.bookingUrl']} onChange={(e) => contact({ bookingUrl: e.target.value })} hint={t('settings.bookingUrlHint')} />
              {!s.contact.bookingUrl && <Check label={t('settings.bookingRequests')} hint={t('settings.bookingRequestsHint')} checked={s.contact.bookingRequests} onChange={(e) => contact({ bookingRequests: e.target.checked })} />}
              <TextField label={t('settings.reviewUrl')} type="url" value={s.contact.reviewUrl} placeholder="https://" error={errors['contact.reviewUrl']} onChange={(e) => contact({ reviewUrl: e.target.value })} hint={t('settings.reviewUrlHint')} />
              <TextField label={t('field.website')} type="url" value={s.contact.website} placeholder="https://" error={errors['contact.website']} onChange={(e) => contact({ website: e.target.value })} />
              <TextField label={t('field.phone')} type="tel" value={s.contact.phone} maxLength={40} onChange={(e) => contact({ phone: e.target.value })} />
              <TextArea label={t('field.address')} value={s.contact.address} maxLength={300} onChange={(e) => contact({ address: e.target.value })} />
            </>
          )
        }}
      </SettingsForm>
    </div>
  )
}

const NumberField = ({ label, hint, value, min, max, step = 1, onChange }: { label: string; hint?: string; value: number; min: number; max: number; step?: number; onChange: (n: number) => void }) => (
  <TextField label={label} hint={hint} type="number" min={min} max={max} step={step} value={Number.isNaN(value) ? '' : value} onChange={(e) => onChange(e.target.valueAsNumber)} required />
)

function ServicesSettings() {
  const { t } = useI18n()
  const catalog = useApi<Catalog>('/business/catalog')
  const { busy, error, run } = useAction()
  const add = (path: string, extra: object) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const name = new FormData(form).get('name')
    void run(async () => {
      await api.post(path, { name, ...extra })
      form.reset()
      catalog.reload()
    })
  }
  return (
    <div className="stack-lg">
      <ErrorNotice error={error} />
      <Load {...catalog}>
        {(c) => (
          <>
            <Card title={t('settings.services')}>
              <p className="hint">{t('services.hint')}</p>
              <div className="stack">
                {c.services.map((s) => (
                  <ServiceRow key={s.id} service={s} onSaved={catalog.reload} />
                ))}
                <form className="inline-form" onSubmit={add('/business/services', { returnIntervalDays: null })}>
                  <TextField label={t('services.add')} name="name" maxLength={100} required />
                  <Button type="submit" variant="secondary" busy={busy}>
                    {t('common.add')}
                  </Button>
                </form>
              </div>
            </Card>
            <Card title={t('settings.staff')}>
              <div className="stack">
                <ul className="rows">
                  {c.staff.map((s) => (
                    <li key={s.id}>
                      <span>{s.name}</span>
                      <Button
                        variant="quiet"
                        busy={busy}
                        aria-label={`${t(s.active ? 'common.deactivate' : 'common.activate')}: ${s.name}`}
                        onClick={() =>
                          void run(async () => {
                            await api.put(`/business/staff/${s.id}`, { name: s.name, active: !s.active })
                            catalog.reload()
                          })
                        }
                      >
                        {t(s.active ? 'common.deactivate' : 'common.activate')}
                      </Button>
                    </li>
                  ))}
                </ul>
                <form className="inline-form" onSubmit={add('/business/staff', {})}>
                  <TextField label={t('services.addStaff')} name="name" maxLength={100} required />
                  <Button type="submit" variant="secondary" busy={busy}>
                    {t('common.add')}
                  </Button>
                </form>
              </div>
            </Card>
          </>
        )}
      </Load>
      <h2 className="section-title">{t('settings.returnRules')}</h2>
      <SettingsForm>
        {(s, set) => {
          const r = s.retention
          const retention = (change: Partial<TenantSettings['retention']>) => set({ ...s, retention: { ...r, ...change } })
          return (
            <>
              <p className="hint">{t('rulesSettings.intro')}</p>
              <NumberField label={t('rulesSettings.default')} value={r.defaultIntervalDays} min={1} max={730} onChange={(n) => retention({ defaultIntervalDays: n })} />
              <NumberField label={t('rulesSettings.gaps')} hint={t('rulesSettings.gapsHint')} value={r.personalMinGaps} min={2} max={10} onChange={(n) => retention({ personalMinGaps: n })} />
              <NumberField label={t('rulesSettings.lead')} value={r.leadDays} min={0} max={30} onChange={(n) => retention({ leadDays: n })} />
              <NumberField label={t('rulesSettings.inactive')} value={r.inactiveAfterDays} min={14} max={1095} onChange={(n) => retention({ inactiveAfterDays: n })} />
              <NumberField label={t('rulesSettings.multiplier')} hint={t('rulesSettings.multiplierHint')} value={r.inactiveMultiplier} min={1.2} max={10} step={0.1} onChange={(n) => retention({ inactiveMultiplier: n })} />
            </>
          )
        }}
      </SettingsForm>
    </div>
  )
}

function MessagingSettings() {
  const { t, tx } = useI18n()
  const { can } = useBusiness()
  const list = useApi<{ suppressions: { channel: Channel; reason: string; count: number }[] }>('/business/suppressions')
  const { busy, error, run } = useAction()
  return (
    <div className="stack-lg">
      <SettingsForm>
        {(s, set) => {
          const m = s.messaging
          const messaging = (change: Partial<TenantSettings['messaging']>) => set({ ...s, messaging: { ...m, ...change } })
          return (
            <>
              <Check checked={m.quietHoursEnabled} onChange={(e) => messaging({ quietHoursEnabled: e.target.checked })} label={t('messaging.quiet')} hint={t('messaging.quietHint')} />
              <div className="cols">
                <TextField label={t('messaging.quietStart')} type="time" value={m.quietStart} disabled={!m.quietHoursEnabled} onChange={(e) => messaging({ quietStart: e.target.value })} required />
                <TextField label={t('messaging.quietEnd')} type="time" value={m.quietEnd} disabled={!m.quietHoursEnabled} onChange={(e) => messaging({ quietEnd: e.target.value })} required />
              </div>
              <div className="cols">
                <NumberField label={t('messaging.max')} value={m.marketingMax} min={1} max={30} onChange={(n) => messaging({ marketingMax: n })} />
                <NumberField label={t('messaging.period')} value={m.marketingPeriodDays} min={1} max={90} onChange={(n) => messaging({ marketingPeriodDays: n })} />
              </div>
              <Check checked={m.transactionalRequiresConsent} onChange={(e) => messaging({ transactionalRequiresConsent: e.target.checked })} label={t('messaging.strict')} hint={t('messaging.strictHint')} />
            </>
          )
        }}
      </SettingsForm>
      <Card title={t('suppression.title')}>
        <div className="stack">
          <p className="hint">{t('suppression.hint')}</p>
          <Load {...list}>
            {(d) =>
              d.suppressions.length === 0 ? (
                <p>{t('suppression.none')}</p>
              ) : (
                <ul className="rows">
                  {d.suppressions.map((s) => (
                    <li key={s.channel + s.reason}>
                      <span>
                        {t(`channel.${s.channel}`)} · {tx(`suppressionReason.${s.reason}`, s.reason)}
                      </span>
                      <strong>{s.count}</strong>
                    </li>
                  ))}
                </ul>
              )
            }
          </Load>
          {can('settings.write') && (
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault()
                const form = e.currentTarget
                const f = Object.fromEntries(new FormData(form))
                void run(async () => {
                  await api.post('/business/suppressions', f)
                  form.reset()
                  list.reload()
                })
              }}
            >
              <SelectField label={t('field.channel')} name="channel">
                {CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {t(`channel.${c}`)}
                  </option>
                ))}
              </SelectField>
              <TextField label={t('suppression.address')} name="address" error={error?.fields.address} required />
              <Button type="submit" variant="secondary" busy={busy}>
                {t('suppression.add')}
              </Button>
            </form>
          )}
          <ErrorNotice error={error} />
        </div>
      </Card>
    </div>
  )
}

const sum = (counts: Record<string, number>, ...keys: string[]) => keys.reduce((n, k) => n + (counts[k] ?? 0), 0)

function SyncSettings() {
  const { t, tx, dateTime } = useI18n()
  const { business, can, refresh } = useBusiness()
  const data = useApi<SyncState>('/sync')
  const [open, setOpen] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const act = (fn: () => Promise<unknown>) =>
    void run(async () => {
      await fn()
      await refresh()
    }).then(data.reload)
  return (
    <Load {...data}>
      {(d) => (
        <div className="stack-lg">
          <FreshnessNotice freshness={d.freshness} />
          <Card title={t('sync.source')}>
            <div className="stack">
              {SYNC_MODES.map((m: SyncMode) => (
                <label key={m} className="check">
                  <input type="radio" name="mode" checked={d.mode === m} disabled={busy || !can('settings.write')} onChange={() => act(() => api.put('/sync/mode', { mode: m }))} />
                  <span>
                    {t(`syncMode.${m}`)}
                    <small>{t(`syncModeHint.${m}`)}</small>
                  </span>
                </label>
              ))}
              {d.freshness.lastUpdatedAt && <p>{t('sync.last', { date: dateTime(d.freshness.lastUpdatedAt, business.timezone) })}</p>}
              <ErrorNotice error={error} />
              <div className="actions">
                {d.mode === 'abookbeauty_mock' && (
                  <Button busy={busy} onClick={() => act(() => api.post('/sync/run'))}>
                    {t('sync.run')}
                  </Button>
                )}
                {d.mode === 'csv' && <ButtonLink to="/customers/import">{t('customers.import')}</ButtonLink>}
              </div>
            </div>
          </Card>
          <SettingsForm>
            {(s, set) => <NumberField label={t('sync.maxAge')} hint={t('sync.maxAgeHint')} value={s.sync.maxDataAgeHours} min={1} max={720} onChange={(n) => set({ ...s, sync: { maxDataAgeHours: n } })} />}
          </SettingsForm>
          <Card title={t('sync.history')}>
            {d.runs.length === 0 ? (
              <p className="hint">{t('sync.none')}</p>
            ) : (
              <ul className="rows">
                {d.runs.map((r) => (
                  <li key={r.id} className="top">
                    <span>
                      {dateTime(r.startedAt, business.timezone)}
                      <small>
                        {r.errorCode
                          ? tx(`syncError.${r.errorCode}`, t('error.generic'))
                          : t('sync.counts', {
                              customers: sum(r.counts, 'customersCreated', 'customersUpdated', 'customersLinked'),
                              appointments: sum(r.counts, 'appointmentsCreated', 'appointmentsUpdated'),
                              unchanged: sum(r.counts, 'unchanged'),
                              errors: sum(r.counts, 'errors'),
                            })}
                      </small>
                      {open === r.id && <SyncErrors id={r.id} />}
                    </span>
                    <span className="list-side">
                      <Badge tone={r.status === 'succeeded' ? 'good' : r.status === 'failed' ? 'bad' : 'neutral'}>{t(`syncStatus.${r.status}`)}</Badge>
                      {(r.counts.errors ?? 0) > 0 && (
                        <button type="button" className="link" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                          {t('sync.showErrors')}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </Load>
  )
}

function SyncErrors({ id }: { id: string }) {
  const { t, tx } = useI18n()
  const data = useApi<{ errors: { type: 'customer' | 'appointment'; externalId: string; code: string }[] }>(`/sync/runs/${id}/errors`)
  return (
    <Load {...data}>
      {(d) => (
        <ul className="facts-list">
          {d.errors.map((e, i) => (
            <li key={i}>
              {t(`syncType.${e.type}`)} {e.externalId}: {tx(`field.${e.code}`, e.code)}
            </li>
          ))}
        </ul>
      )}
    </Load>
  )
}

function PrivacySettings() {
  const { t } = useI18n()
  const [months, setMonths] = useState(0)
  const preview = useApi<{ customers: number }>(months > 0 && months <= 120 ? `/business/privacy/preview?months=${months}` : null)
  return (
    <div className="stack-lg">
      <SettingsForm>
        {(s, set) => (
          <>
            <NumberField
              label={t('privacy.retention')}
              hint={t('privacy.retentionHint')}
              value={s.privacy.customerRetentionMonths}
              min={0}
              max={120}
              onChange={(n) => {
                setMonths(n)
                set({ ...s, privacy: { ...s.privacy, customerRetentionMonths: n } })
              }}
            />
            <Check checked={s.privacy.doubleOptIn} onChange={(e) => set({ ...s, privacy: { ...s.privacy, doubleOptIn: e.target.checked } })} label={t('privacy.doubleOptIn')} hint={t('privacy.doubleOptInHint')} />
            {months > 0 && !preview.loading && preview.data && <Notice tone={preview.data.customers > 0 ? 'bad' : 'neutral'}>{t('privacy.preview', { n: preview.data.customers })}</Notice>}
          </>
        )}
      </SettingsForm>
      <Card title={t('privacy.requests')}>
        <p>{t('privacy.requestsBody')}</p>
        <Link to="/customers">{t('customers.find')}</Link>
      </Card>
      <CloseBusinessCard />
    </div>
  )
}

function TeamSettings() {
  const { t, date } = useI18n()
  const { me } = useBusiness()
  const { refresh } = useSession()
  const data = useApi<{ members: { id: string; name: string; email: string; role: Role }[]; invitations: { id: string; email: string; role: Role; expiresAt: string }[] }>('/business/team')
  const [sent, setSent] = useState<{ url: string; email: 'sent' | 'simulated' | 'none' } | null>(null)
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  const { busy, error, run } = useAction()
  const act = (userId: string | null, fn: () => Promise<unknown>) =>
    run(async () => {
      await fn()
      if (userId === me.user.id) await refresh()
      else data.reload()
    })
  return (
    <div className="stack-lg">
      {!removing && <ErrorNotice error={error} />}
      <Load {...data}>
        {(d) => (
          <Card title={t('settings.team')}>
            <ul className="rows">
              {d.members.map((m) => (
                <li key={m.id}>
                  <span>
                    <strong>{m.name}</strong>
                    <small>{m.email}</small>
                  </span>
                  <span className="actions">
                    <select aria-label={t('team.roleOf', { name: m.name })} value={m.role} disabled={busy} onChange={(e) => void act(m.id, () => api.put(`/business/team/${m.id}`, { role: e.target.value }))}>
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {t(`role.${r}`)}
                        </option>
                      ))}
                    </select>
                    <Button variant="quiet" aria-label={`${t('common.remove')}: ${m.name}`} onClick={() => setRemoving(m)}>
                      {t('common.remove')}
                    </Button>
                  </span>
                </li>
              ))}
              {d.invitations.map((i) => (
                <li key={i.id}>
                  <span>
                    {i.email}
                    <small>
                      {t(`role.${i.role}`)} · {t('team.expires', { date: date(i.expiresAt) })}
                    </small>
                  </span>
                  <Button variant="quiet" busy={busy} aria-label={`${t('team.revoke')}: ${i.email}`} onClick={() => void act(null, () => api.delete(`/business/team/invitations/${i.id}`))}>
                    {t('team.revoke')}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Load>
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault()
          const form = e.currentTarget
          const f = Object.fromEntries(new FormData(form))
          void act(null, async () => {
            setSent(await api.post<{ url: string; email: 'sent' | 'simulated' | 'none' }>('/business/team/invitations', f))
            form.reset()
          })
        }}
      >
        <h2>{t('team.invite')}</h2>
        <p className="hint">{t('team.inviteHint')}</p>
        <div className="cols">
          <TextField label={t('field.email')} name="email" type="email" required />
          <SelectField label={t('field.role')} name="role" defaultValue="staff">
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`role.${r}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <ul className="facts-list">
          {ROLES.map((r) => (
            <li key={r}>
              <strong>{t(`role.${r}`)}</strong>: {t(`roleHint.${r}`)}
            </li>
          ))}
        </ul>
        <div className="actions">
          <Button type="submit" busy={busy}>
            {t('team.createLink')}
          </Button>
        </div>
        {sent && (
          <>
            <Notice tone={sent.email === 'none' ? 'warn' : 'good'}>{t(`team.mail.${sent.email}`)}</Notice>
            <TextField label={t('team.link')} value={sent.url} hint={t('team.linkHint')} onFocus={(e) => e.target.select()} readOnly />
          </>
        )}
      </form>
      {removing && (
        <Confirm
          title={t('team.removeTitle', { name: removing.name })}
          body={t('team.removeBody')}
          confirm={t('common.remove')}
          danger
          busy={busy}
          error={error}
          onClose={() => setRemoving(null)}
          onConfirm={() => void act(removing.id, () => api.delete(`/business/team/${removing.id}`)).then((ok) => ok && setRemoving(null))}
        />
      )}
    </div>
  )
}

export function ModuleList({ modules, action }: { modules: ModuleInfo[]; action?: (m: ModuleInfo) => ReactNode }) {
  const { t } = useI18n()
  return (
    <ul className="rows">
      {modules.map((m) => (
        <li key={m.key}>
          <span>
            {m.number}. {m.name}
            <small>{t(`module.${m.key}`)}</small>
            {isBuilt(m.key) && !m.enabled && <small>{t(m.inPlan ? 'modules.off' : 'modules.notInPlan')}</small>}
          </span>
          <span className="actions">
            <Badge tone={m.status === 'available' ? 'good' : m.status === 'partial' ? 'warn' : 'neutral'}>{t(`moduleStatus.${m.status}`)}</Badge>
            {action?.(m)}
          </span>
        </li>
      ))}
    </ul>
  )
}

function ModulesSettings() {
  const { t } = useI18n()
  const data = useApi<{ modules: ModuleInfo[] }>('/business/modules')
  return (
    <Card>
      <p className="hint">{t('modules.hint')}</p>
      <Load {...data}>{(d) => <ModuleList modules={d.modules} />}</Load>
    </Card>
  )
}

function AuditSettings() {
  const { t, tx, dateTime } = useI18n()
  const { business } = useBusiness()
  const [before, setBefore] = useState<string | null>(null)
  const data = useApi<{ entries: { id: string; actorType: string; actorName: string | null; action: string; createdAt: string }[] }>(`/business/audit${before ? `?before=${encodeURIComponent(before)}` : ''}`)
  return (
    <Load {...data}>
      {(d) => (
        <Card>
          <p className="hint">{t('audit.hint')}</p>
          <ul className="rows">
            {d.entries.map((e) => (
              <li key={e.id}>
                <span>
                  {tx(`audit.${e.action}`, e.action)}
                  <small>{e.actorName ?? tx(`actor.${e.actorType}`, t('actor.system'))}</small>
                </span>
                <small>{dateTime(e.createdAt, business.timezone)}</small>
              </li>
            ))}
          </ul>
          <div className="actions">
            {before && (
              <Button variant="secondary" onClick={() => setBefore(null)}>
                {t('audit.newest')}
              </Button>
            )}
            {d.entries.length === 50 && (
              <Button variant="secondary" onClick={() => setBefore(d.entries.at(-1)!.createdAt)}>
                {t('audit.older')}
              </Button>
            )}
          </div>
        </Card>
      )}
    </Load>
  )
}

/** For whoever has no business to open settings in: administrators, resellers, and people who left their last business. */
export function AccountPage() {
  const { t } = useI18n()
  const { me } = useSession()
  return (
    <div className="public wide">
      <header>
        <Logo />
        <Link to="/">{t('common.back')}</Link>
      </header>
      <main>
        <PageHead title={t('settings.account')} />
        <VerifyNotice />
        {me && <AccountSettings />}
      </main>
    </div>
  )
}

function AccountSettings() {
  const { t, language, setLanguage } = useI18n()
  const session = useSession()
  const me = session.me!
  const { refresh } = session
  const lang = useAction()
  const password = useAction()
  const switcher = useAction()
  const [saved, setSaved] = useState(false)
  return (
    <div className="stack-lg">
      <Card title={me.user.name} action={<SignOut />}>
        <div className="stack">
          <p>{me.user.email}</p>
          <SelectField
            label={t('settings.myLanguage')}
            value={language}
            onChange={(e) => {
              const l = e.target.value as Language
              void setLanguage(l)
              void lang.run(() => api.post('/auth/language', { language: l }))
            }}
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_NAMES[l]}
              </option>
            ))}
          </SelectField>
          <ErrorNotice error={lang.error} />
          {me.business && me.businesses.length > 1 && (
            <SelectField
              label={t('settings.switch')}
              value={me.business.id}
              onChange={(e) =>
                void switcher.run(async () => {
                  await api.post('/auth/switch', { tenantId: e.target.value })
                  await refresh()
                })
              }
            >
              {me.businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </SelectField>
          )}
          {me.business && <Link to="/businesses" className="tap">{t('businesses.title')}</Link>}
          {me.user.isPlatformAdmin && <Link to="/platform">{t('platform.title')}</Link>}
        </div>
      </Card>
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault()
          const form = e.currentTarget
          const f = Object.fromEntries(new FormData(form))
          void password
            .run(async () => {
              await api.post('/auth/password', f)
              await refresh()
              form.reset()
            })
            .then(setSaved)
        }}
      >
        <h2>{t('settings.password')}</h2>
        <input type="text" name="" autoComplete="username" value={me.user.email} readOnly hidden />
        <TextField label={t('settings.currentPassword')} name="current" type="password" autoComplete="current-password" required />
        <TextField label={t('settings.newPassword')} name="next" type="password" autoComplete="new-password" minLength={me.user.isPlatformAdmin ? ADMIN_PASSWORD_MIN : 10} hint={t(me.user.isPlatformAdmin ? 'adminSetup.passwordHint' : 'auth.passwordHint')} error={password.error?.fields.next} required />
        <ErrorNotice error={password.error} />
        {saved && <Notice tone="good">{t('settings.passwordSaved')}</Notice>}
        <div className="actions">
          <Button type="submit" busy={password.busy}>
            {t('common.save')}
          </Button>
        </div>
      </form>
      <SecurityCards />
      {!me.user.isPlatformAdmin && <DeleteAccount />}
    </div>
  )
}

function DeleteAccount() {
  const { t } = useI18n()
  const { refresh, ...session } = useSession()
  const me = session.me!
  const [asking, setAsking] = useState(false)
  return (
    <Card title={t('account.delete')}>
      <div className="stack">
        <p>{t('account.deleteHint')}</p>
        <div className="actions">
          <Button variant="secondary" onClick={() => setAsking(true)}>
            {t('account.delete')}
          </Button>
        </div>
      </div>
      {asking && (
        <ReauthDialog
          title={t('account.deleteTitle')}
          body={t('account.deleteBody')}
          confirm={t('account.delete')}
          danger
          withCode={me.user.twoStep}
          onClose={() => setAsking(false)}
          onSubmit={async (v) => {
            await api.post('/auth/account/delete', v)
            await refresh()
          }}
        />
      )}
    </Card>
  )
}
