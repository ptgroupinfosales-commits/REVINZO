import { useState } from 'react'
import { LANGUAGES, type Channel, type Language } from '../../shared/constants'
import type { Freshness } from '../../shared/domain/schedule'
import type { SegmentRules } from '../../shared/domain/segments'
import { TEMPLATE_VARIABLES, unknownVariables } from '../../shared/domain/template-variables'
import type { MessageContent } from '../../shared/domain/templates'
import type { RetentionResult } from '../../shared/domain/retention'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { LANGUAGE_NAMES, useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { Catalog, CustomerList } from '../lib/types'
import { Badge, Button, ButtonLink, Check, ErrorNotice, Notice, SelectField, TextArea, TextField, type Tone } from './ui'

export const STATUS_TONE: Record<RetentionResult['status'], Tone> = {
  no_visits: 'neutral',
  booked: 'good',
  unresolved: 'warn',
  active: 'good',
  due: 'warn',
  inactive: 'bad',
}
export const StatusBadge = ({ status }: { status: RetentionResult['status'] }) => {
  const { t } = useI18n()
  return <Badge tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Badge>
}

/** The rule behind a status, in one or two sentences. */
export function Explanation({ retention: r, services }: { retention: RetentionResult; services?: Catalog['services'] }) {
  const { t, date } = useI18n()
  const { business } = useBusiness()
  if (!r.interval || !r.lastVisitAt || !r.dueAt) return <>{t(r.status === 'unresolved' ? 'explain.unresolved' : r.status === 'booked' ? 'explain.booked' : 'explain.noVisits')}</>
  const service = services?.find((s) => s.id === r.interval?.serviceId)?.name ?? t('explain.lastService')
  const basis =
    r.interval.basis === 'personal'
      ? t('explain.personal', { days: r.interval.days, samples: r.interval.samples, service })
      : r.interval.basis === 'service'
        ? t('explain.service', { days: r.interval.days, service })
        : t('explain.default', { days: r.interval.days })
  return (
    <>
      {t('explain.last', { date: date(r.lastVisitAt, business.timezone), n: r.daysSinceLastVisit ?? 0 })} {basis} {t('explain.due', { date: date(r.dueAt, business.timezone) })}
      {r.status === 'booked' && ` ${t('explain.booked')}`}
      {r.status === 'unresolved' && ` ${t('explain.unresolved')}`}
    </>
  )
}

export function FreshnessNotice({ freshness: f }: { freshness: Freshness }) {
  const { t, dateTime } = useI18n()
  const { business, can } = useBusiness()
  if (f.state === 'live' || f.state === 'fresh') return null
  return (
    <Notice tone="warn" action={can('sync.read') && <ButtonLink to="/settings/sync" variant="secondary">{t('fresh.fix')}</ButtonLink>}>
      {f.state === 'never' ? t('fresh.never') : t('fresh.stale', { date: dateTime(f.lastUpdatedAt!, business.timezone), hours: f.maxAgeHours })}
    </Notice>
  )
}

/** Figures are kept until something changes, so the page says from when they are. */
export function CountedAt({ at }: { at: string }) {
  const { t, dateTime } = useI18n()
  const { business } = useBusiness()
  return <p className="hint counted">{t('common.countedAt', { date: dateTime(at, business.timezone) })}</p>
}

export function ServiceRow({ service, onSaved }: { service: Catalog['services'][number]; onSaved: () => void }) {
  const { t } = useI18n()
  const [name, setName] = useState(service.name)
  const [days, setDays] = useState(String(service.returnIntervalDays ?? ''))
  const { busy, error, run } = useAction()
  const changed = name !== service.name || days !== String(service.returnIntervalDays ?? '')
  const save = (active: boolean) =>
    void run(async () => {
      await api.put(`/business/services/${service.id}`, { name, returnIntervalDays: days === '' ? null : Number(days), active })
      onSaved()
    })
  return (
    <form
      className="service-row"
      onSubmit={(e) => {
        e.preventDefault()
        save(service.active)
      }}
    >
      <TextField label={t('field.service')} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required disabled={!service.active} />
      <TextField label={t('services.interval')} type="number" min={1} max={730} value={days} placeholder={t('services.default')} onChange={(e) => setDays(e.target.value)} disabled={!service.active} />
      <div className="actions">
        {changed && (
          <Button type="submit" busy={busy}>
            {t('common.save')}
          </Button>
        )}
        <Button variant="quiet" busy={busy} onClick={() => save(!service.active)}>
          {t(service.active ? 'common.deactivate' : 'common.activate')}
        </Button>
      </div>
      <ErrorNotice error={error} />
    </form>
  )
}

const toggle = <T,>(list: T[], value: T): T[] => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

export function RulesEditor({ rules, onChange }: { rules: SegmentRules; onChange: (r: SegmentRules) => void }) {
  const { t } = useI18n()
  const { has } = useBusiness()
  const catalog = useApi<Catalog>('/business/catalog')
  const list = useApi<CustomerList>('/customers')
  const set = (change: Partial<SegmentRules>) => onChange({ ...rules, ...change })
  const number = (v: string) => (v === '' ? null : Math.max(0, Math.floor(Number(v))))
  const group = <T extends string>(legend: string, options: { value: T; label: string }[], selected: T[], update: (v: T[]) => void) =>
    options.length > 0 && (
      <fieldset className="chips">
        <legend>{legend}</legend>
        {options.map((o) => (
          <label key={o.value} className="chip">
            <input type="checkbox" checked={selected.includes(o.value)} onChange={() => update(toggle(selected, o.value))} />
            <span>{o.label}</span>
          </label>
        ))}
      </fieldset>
    )
  return (
    <div className="stack">
      {group(t('rules.status'), (['due', 'inactive', 'active', 'no_visits'] as const).map((s) => ({ value: s, label: t(`status.${s}`) })), rules.retention, (retention) => set({ retention }))}
      {group(t('field.tags'), (list.data?.tags ?? []).map((x) => ({ value: x.tag, label: x.tag })), rules.tags, (tags) => set({ tags }))}
      {group(t('rules.hadService'), (catalog.data?.services ?? []).map((s) => ({ value: s.id, label: s.name })), rules.serviceIds, (serviceIds) => set({ serviceIds }))}
      {group(t('field.preferredStaff'), (catalog.data?.staff ?? []).map((s) => ({ value: s.id, label: s.name })), rules.staffIds, (staffIds) => set({ staffIds }))}
      {group(t('common.language'), LANGUAGES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] })), rules.languages, (languages) => set({ languages }))}
      <div className="cols">
        <TextField label={t('rules.minVisits')} type="number" min={0} max={1000} value={rules.minVisits ?? ''} onChange={(e) => set({ minVisits: number(e.target.value) })} />
        <TextField label={t('rules.lastVisit')} type="number" min={0} max={3650} value={rules.lastVisitBeforeDays ?? ''} onChange={(e) => set({ lastVisitBeforeDays: number(e.target.value) })} />
        <TextField label={t('rules.maxVisits')} type="number" min={0} max={1000} value={rules.maxVisits ?? ''} onChange={(e) => set({ maxVisits: number(e.target.value) })} />
        <TextField label={t('rules.lastVisitWithin')} type="number" min={1} max={3650} value={rules.lastVisitWithinDays ?? ''} onChange={(e) => set({ lastVisitWithinDays: number(e.target.value) || null })} />
        {has('loyalty') && <TextField label={t('rules.minPoints')} type="number" min={1} max={1000000} value={rules.minPoints ?? ''} onChange={(e) => set({ minPoints: number(e.target.value) || null })} />}
      </div>
      <Check checked={rules.excludeBooked} onChange={(e) => set({ excludeBooked: e.target.checked })} label={t('rules.excludeBooked')} hint={t('rules.excludeBookedHint')} />
    </div>
  )
}

export function ContentEditor({ content, onChange, channel }: { content: MessageContent; onChange: (c: MessageContent) => void; channel: Channel }) {
  const { t } = useI18n()
  const { business } = useBusiness()
  const present = LANGUAGES.filter((l) => content[l])
  const [chosen, setChosen] = useState<Language>(business.defaultLanguage)
  const current = content[chosen] ? chosen : (present[0] ?? 'en')
  const text = content[current] ?? { subject: '', body: '' }
  const set = (change: Partial<typeof text>) => onChange({ ...content, [current]: { ...text, ...change } })
  const missing = LANGUAGES.filter((l) => !content[l])
  const unknown = unknownVariables(text.subject + text.body)
  return (
    <div className="stack">
      <div className="actions" role="group" aria-label={t('content.languages')}>
        {present.map((l) => (
          <button key={l} type="button" className="pill" aria-pressed={l === current} onClick={() => setChosen(l)}>
            {LANGUAGE_NAMES[l]}
          </button>
        ))}
        {missing.length > 0 && (
          <select
            className="language"
            aria-label={t('content.addLanguage')}
            value=""
            onChange={(e) => {
              const l = e.target.value as Language
              onChange({ ...content, [l]: { ...text } })
              setChosen(l)
            }}
          >
            <option value="">+ {t('content.addLanguage')}</option>
            {missing.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_NAMES[l]}
              </option>
            ))}
          </select>
        )}
      </div>
      {channel === 'email' && <TextField label={t('content.subject')} value={text.subject} maxLength={150} onChange={(e) => set({ subject: e.target.value })} />}
      <TextArea label={t('content.body')} value={text.body} rows={6} maxLength={2000} onChange={(e) => set({ body: e.target.value })} hint={t('content.unsubscribeHint')} />
      {unknown.length > 0 && <Notice tone="bad">{t('content.unknown', { names: unknown.map((u) => `{{${u}}}`).join(', ') })}</Notice>}
      <div className="actions">
        {TEMPLATE_VARIABLES.map((v) => (
          <button key={v} type="button" className="pill" onClick={() => set({ body: `${text.body}{{${v}}}` })}>
            + {t(`variable.${v}`)}
          </button>
        ))}
        {present.length > 1 && (
          <Button
            variant="quiet"
            onClick={() => {
              const next = { ...content }
              delete next[current]
              onChange(next)
            }}
          >
            {t('content.removeLanguage')}
          </Button>
        )}
      </div>
    </div>
  )
}

export const ChannelSelect = ({ value, onChange }: { value: Channel; onChange: (c: Channel) => void }) => {
  const { t } = useI18n()
  return (
    <SelectField label={t('field.channel')} value={value} onChange={(e) => onChange(e.target.value as Channel)}>
      {(['email', 'sms', 'whatsapp'] as const).map((c) => (
        <option key={c} value={c}>
          {t(`channel.${c}`)}
        </option>
      ))}
    </SelectField>
  )
}

export const MESSAGE_TONE: Record<string, Tone> = { sent: 'good', failed: 'bad', skipped: 'warn', cancelled: 'neutral', queued: 'neutral', leased: 'neutral', dispatching: 'neutral' }
export const MessageStatus = ({ status, reason }: { status: string; reason: string | null }) => {
  const { t, tx } = useI18n()
  return (
    <>
      <Badge tone={MESSAGE_TONE[status]}>{tx(`message.${status}`, t('message.queued'))}</Badge>
      {reason && <small> {tx(`reason.${reason}`, t('reason.other'))}</small>}
    </>
  )
}
