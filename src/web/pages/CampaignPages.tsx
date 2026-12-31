import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import type { Channel, Language } from '../../shared/constants'
import { parseDateTime } from '../../shared/domain/datetime'
import { noRules } from '../../shared/domain/segment-defaults'
import type { SegmentRules } from '../../shared/domain/segments'
import type { MessageContent } from '../../shared/domain/templates'
import { ChannelSelect, ContentEditor, MessageStatus, RulesEditor } from '../components/shared'
import { Badge, Button, ButtonLink, Card, Confirm, Empty, ErrorNotice, Load, Notice, PageHead, SelectField, Tabs, TextField, type Tone } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi, useDebounced } from '../lib/hooks'
import { LANGUAGE_NAMES, useI18n } from '../lib/i18n'
import { toLocalInput } from '../lib/local-time'
import { useBusiness } from '../lib/session'
import type { CampaignDetail, CampaignPreview, CampaignStatus, CampaignSummary, MessageSummary, Segment, Template } from '../lib/types'

const TONE: Record<CampaignStatus, Tone> = { draft: 'neutral', pending_approval: 'warn', scheduled: 'good', sending: 'good', completed: 'good', cancelled: 'neutral' }

const CampaignBadge = ({ status }: { status: CampaignStatus }) => {
  const { t } = useI18n()
  return <Badge tone={TONE[status]}>{t(`campaign.${status}`)}</Badge>
}

function CampaignTabs({ current }: { current: string }) {
  const { t } = useI18n()
  return (
    <Tabs
      current={current}
      items={[
        { key: 'list', to: '/campaigns', label: t('nav.campaigns') },
        { key: 'templates', to: '/campaigns/templates', label: t('templates.title') },
        { key: 'outbox', to: '/campaigns/outbox', label: t('outbox.title') },
      ]}
    />
  )
}

export function CampaignsPage() {
  const { t, dateTime } = useI18n()
  const { business } = useBusiness()
  const data = useApi<{ campaigns: CampaignSummary[] }>('/campaigns')
  return (
    <>
      <PageHead title={t('nav.campaigns')}>
        <ButtonLink to="/campaigns/new">{t('campaign.new')}</ButtonLink>
      </PageHead>
      <CampaignTabs current="list" />
      <Load {...data}>
        {(d) =>
          d.campaigns.length === 0 ? (
            <Empty action={<ButtonLink to="/growth" variant="secondary">{t('growth.contact')}</ButtonLink>}>{t('campaign.none')}</Empty>
          ) : (
            <ul className="list">
              {d.campaigns.map((c) => (
                <li key={c.id}>
                  <Link to={`/campaigns/${c.id}`}>
                    <span className="list-main">
                      <strong>{c.name}</strong>
                      <small>
                        {t(`channel.${c.channel}`)}
                        {c.scheduledAt && ` · ${dateTime(c.scheduledAt, business.timezone)}`}
                      </small>
                    </span>
                    <span className="list-side">
                      {c.recipients > 0 && <small>{t('campaign.sentOf', { sent: c.sent, total: c.recipients })}</small>}
                      <CampaignBadge status={c.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </Load>
    </>
  )
}

interface Draft {
  name: string
  channel: Channel
  rules: SegmentRules
  content: MessageContent
  scheduledAt: string | null
  controlPercent: number
}

export function NewCampaignPage() {
  const { t } = useI18n()
  const [params] = useSearchParams()
  const templates = useApi<{ templates: Template[] }>('/campaigns/templates')
  const segments = useApi<{ segments: Segment[] }>('/growth/segments')
  const audience = params.get('audience')
  return (
    <>
      <PageHead title={t('campaign.new')} back={{ to: '/campaigns', label: t('nav.campaigns') }} />
      <Load {...templates}>
        {(d) => (
          <Load {...segments}>
            {(s) => {
              const segment = s.segments.find((x) => x.id === params.get('segment'))
              const first = d.templates.find((x) => x.kind === 'campaign')
              return (
                <CampaignEditor
                  templates={d.templates}
                  segments={s.segments}
                  initial={{
                    name: segment?.name ?? (audience === 'due' || audience === 'inactive' ? t(`status.${audience}`) : ''),
                    channel: 'email',
                    rules: segment?.rules ?? { ...noRules(), retention: [audience === 'inactive' ? 'inactive' : 'due'] },
                    content: first?.content ?? { en: { subject: '', body: '' } },
                    scheduledAt: null,
                    controlPercent: 0,
                  }}
                />
              )
            }}
          </Load>
        )}
      </Load>
    </>
  )
}

function CampaignEditor({ id, initial, templates, segments, onSaved }: { id?: string; initial: Draft; templates: Template[]; segments: Segment[]; onSaved?: () => void }) {
  const { t, tx } = useI18n()
  const { business } = useBusiness()
  const navigate = useNavigate()
  const [draft, setDraft] = useState(initial)
  const [when, setWhen] = useState(initial.scheduledAt ? toLocalInput(initial.scheduledAt, business.timezone) : '')
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }))
  const { busy, error, run } = useAction()
  const preview = useAction()
  const [result, setResult] = useState<CampaignPreview | null>(null)
  const { run: runPreview } = preview

  const settled = useDebounced(JSON.stringify({ channel: draft.channel, rules: draft.rules, content: draft.content }), 400)
  useEffect(() => {
    let current = true
    void runPreview(async () => {
      const r = await api.post<CampaignPreview>('/campaigns/preview', JSON.parse(settled))
      if (current) setResult(r)
    })
    return () => {
      current = false
    }
  }, [settled, runPreview])

  const save = (submit: boolean) =>
    void run(async () => {
      const body = { ...draft, scheduledAt: when ? parseDateTime(when, business.timezone) : null }
      let target = id
      if (id) await api.put(`/campaigns/${id}`, body)
      else target = (await api.post<{ id: string }>('/campaigns', body)).id
      if (submit) {
        try {
          await api.post(`/campaigns/${target}/submit`)
        } catch (e) {
          // The draft exists now: continue there instead of creating it a second time.
          if (!id) await navigate(`/campaigns/${target}?submit=failed`)
          throw e
        }
      }
      onSaved?.()
      await navigate(`/campaigns/${target}`)
    })

  return (
    <div className="split editor">
      <form
        className="stack-lg"
        onSubmit={(e) => {
          e.preventDefault()
          save(true)
        }}
      >
        <Card title={t('campaign.basics')}>
          <div className="stack">
            <TextField label={t('field.name')} value={draft.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} hint={t('campaign.nameHint')} required />
            <div className="cols">
              <ChannelSelect value={draft.channel} onChange={(channel) => set({ channel })} />
              <TextField label={t('campaign.when')} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} hint={t('campaign.whenHint', { timezone: business.timezone })} />
            </div>
          </div>
        </Card>
        <Card title={t('campaign.audience')}>
          <div className="stack">
            {segments.length > 0 && (
              <SelectField label={t('campaign.useSegment')} value="" onChange={(e) => set({ rules: segments.find((s) => s.id === e.target.value)!.rules })}>
                <option value="" disabled>
                  {t('common.choose')}
                </option>
                {segments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </SelectField>
            )}
            <RulesEditor rules={draft.rules} onChange={(rules) => set({ rules })} />
            <SelectField label={t('campaign.control')} hint={t('campaign.controlHint')} value={draft.controlPercent} onChange={(e) => set({ controlPercent: Number(e.target.value) })}>
              {[...new Set([0, 10, 20, 30, 50, draft.controlPercent])].sort((a, b) => a - b).map((p) => (
                <option key={p} value={p}>
                  {p === 0 ? t('campaign.controlNone') : `${p}%`}
                </option>
              ))}
            </SelectField>
          </div>
        </Card>
        <Card title={t('campaign.message')}>
          <div className="stack">
            <SelectField label={t('campaign.useTemplate')} value="" onChange={(e) => set({ content: templates.find((x) => x.id === e.target.value)!.content })}>
              <option value="" disabled>
                {t('common.choose')}
              </option>
              {templates
                .filter((x) => x.kind === 'campaign')
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </SelectField>
            <ContentEditor content={draft.content} channel={draft.channel} onChange={(content) => set({ content })} />
          </div>
        </Card>
        <ErrorNotice error={error} />
        <div className="actions">
          <Button type="submit" busy={busy}>
            {t('campaign.submit')}
          </Button>
          <Button variant="secondary" busy={busy} disabled={!draft.name.trim()} onClick={() => save(false)}>
            {t('campaign.saveDraft')}
          </Button>
        </div>
      </form>
      <aside className="stack-lg sticky" aria-label={t('campaign.preview')}>
        <Card title={t('campaign.preview')}>
          {preview.error && <ErrorNotice error={preview.error} />}
          {result && (
            <div className="stack">
              {result.stale && <Notice tone="bad">{t('error.data_stale')}</Notice>}
              <p className="big">
                <strong>{result.eligible - Math.floor((result.eligible * draft.controlPercent) / 100)}</strong> {t('campaign.willReceive')}
              </p>
              {draft.controlPercent > 0 && <p className="hint">{t('campaign.controlCount', { n: Math.floor((result.eligible * draft.controlPercent) / 100) })}</p>}
              <p className="hint">{t('campaign.matched', { n: result.matched })}</p>
              {Object.keys(result.excluded).length > 0 && (
                <ul className="facts-list">
                  <li>{t('campaign.leftOut')}</li>
                  {Object.entries(result.excluded).map(([reason, n]) => (
                    <li key={reason}>
                      {n} × {tx(`reason.${reason}`, t('reason.other'))}
                    </li>
                  ))}
                </ul>
              )}
              <div className="message" lang={result.message.language}>
                <small>{LANGUAGE_NAMES[result.message.language]}</small>
                {draft.channel === 'email' && <strong>{result.message.subject}</strong>}
                {result.message.body}
              </div>
              {result.recipients.length > 0 && (
                <details>
                  <summary>{t('campaign.recipients')}</summary>
                  <ul className="facts-list">
                    {result.recipients.map((r) => (
                      <li key={r.id}>{r.name}</li>
                    ))}
                    {result.eligible > result.recipients.length && <li>…</li>}
                  </ul>
                </details>
              )}
            </div>
          )}
        </Card>
      </aside>
    </div>
  )
}

export function CampaignPage() {
  const { id = '' } = useParams()
  const { t, dateTime } = useI18n()
  const { business, can } = useBusiness()
  const detail = useApi<CampaignDetail>(`/campaigns/${id}`)
  const [params] = useSearchParams()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState<'approve' | 'cancel' | null>(null)
  const { busy, error, run } = useAction()
  const act = (path: string) =>
    void run(async () => {
      await api.post(path)
      detail.reload()
    }).then((ok) => ok && setConfirming(null))
  return (
    <Load {...detail}>
      {({ campaign: c, recipientCount, controlCount, recipients, statuses, results, comparison }) => {
        if (editing && c.status === 'draft') return <EditCampaign draft={c} onSaved={() => { setEditing(false); detail.reload() }} />
        const running = c.status === 'scheduled' || c.status === 'sending'
        return (
          <>
            <PageHead title={c.name} back={{ to: '/campaigns', label: t('nav.campaigns') }}>
              {c.status === 'draft' && (
                <>
                  <Button variant="secondary" onClick={() => setEditing(true)}>
                    {t('common.edit')}
                  </Button>
                  <Button busy={busy} onClick={() => act(`/campaigns/${id}/submit`)}>
                    {t('campaign.submit')}
                  </Button>
                </>
              )}
              {c.status === 'pending_approval' && (
                <>
                  <Button variant="secondary" busy={busy} onClick={() => act(`/campaigns/${id}/reject`)}>
                    {t('campaign.reject')}
                  </Button>
                  {can('campaigns.approve') && <Button onClick={() => setConfirming('approve')}>{t('campaign.approve')}</Button>}
                </>
              )}
              {running && (
                <Button variant="secondary" busy={busy} onClick={() => act('/campaigns/process')}>
                  {t('outbox.run')}
                </Button>
              )}
              {c.status !== 'completed' && c.status !== 'cancelled' && (
                <Button variant="danger" onClick={() => setConfirming('cancel')}>
                  {t('campaign.cancel')}
                </Button>
              )}
            </PageHead>
            <div className="stack-lg">
              {!confirming && <ErrorNotice error={error} />}
              {params.get('submit') === 'failed' && c.status === 'draft' && !error && <Notice tone="warn">{t('campaign.submitFailed')}</Notice>}
              {c.status === 'pending_approval' && !can('campaigns.approve') && <Notice>{t('campaign.waiting')}</Notice>}
              <div className="split">
                <div className="stack-lg">
                  <Card title={t('field.status')} action={<CampaignBadge status={c.status} />}>
                    <dl className="facts">
                      <div>
                        <dt>{t('field.channel')}</dt>
                        <dd>{t(`channel.${c.channel}`)}</dd>
                      </div>
                      <div>
                        <dt>{t('campaign.when')}</dt>
                        <dd>{c.scheduledAt ? dateTime(c.scheduledAt, business.timezone) : t('campaign.afterApproval')}</dd>
                      </div>
                      {c.status !== 'draft' && (
                        <div>
                          <dt>{t('campaign.recipients')}</dt>
                          <dd>
                            {recipientCount}
                            {controlCount > 0 && <small className="block">{t('campaign.controlCount', { n: controlCount })}</small>}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </Card>
                  {statuses.length > 0 && (
                    <Card title={t('campaign.delivery')}>
                      <ul className="rows">
                        {statuses.map((s) => (
                          <li key={`${s.status}${s.reason}`}>
                            <span>
                              <MessageStatus status={s.status} reason={s.reason} />
                            </span>
                            <strong>{s.count}</strong>
                          </li>
                        ))}
                      </ul>
                      <p>{t('campaign.results', { n: results.customersWithVisit, days: results.windowDays })}</p>
                      <p className="hint">{t('campaign.resultsHint')}</p>
                    </Card>
                  )}
                  {comparison && <Comparison c={comparison} days={results.windowDays} />}
                  {recipients.length > 0 && (
                    <Card title={t('campaign.recipients')}>
                      <ul className="rows">
                        {recipients.map((r) => (
                          <li key={r.id}>
                            <Link to={`/customers/${r.id}`}>{r.name}</Link>
                            {r.status && (
                              <span>
                                <MessageStatus status={r.status} reason={r.reason} />
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                      {recipientCount > recipients.length && <p className="hint">{t('campaign.firstShown', { n: recipients.length })}</p>}
                    </Card>
                  )}
                </div>
                <Card title={t('campaign.message')}>
                  <div className="stack">
                    {Object.entries(c.content).map(([l, m]) => (
                      <div key={l} className="message" lang={l}>
                        <small>{LANGUAGE_NAMES[l as Language]}</small>
                        {c.channel === 'email' && <strong>{m.subject}</strong>}
                        {m.body}
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
            {confirming === 'approve' && (
              <Confirm
                title={t('campaign.approveTitle')}
                body={t('campaign.approveBody', { n: recipientCount, channel: t(`channel.${c.channel}`), when: c.scheduledAt ? dateTime(c.scheduledAt, business.timezone) : t('campaign.now') })}
                confirm={t('campaign.approve')}
                busy={busy}
                error={error}
                onClose={() => setConfirming(null)}
                onConfirm={() => act(`/campaigns/${id}/approve`)}
              />
            )}
            {confirming === 'cancel' && (
              <Confirm title={t('campaign.cancel')} body={t('campaign.cancelBody')} confirm={t('campaign.cancel')} danger busy={busy} error={error} onClose={() => setConfirming(null)} onConfirm={() => act(`/campaigns/${id}/cancel`)} />
            )}
          </>
        )
      }}
    </Load>
  )
}

/** The only place that says something about the effect of a message, because only here a random group got none. */
function Comparison({ c, days }: { c: NonNullable<CampaignDetail['comparison']>; days: number }) {
  const { t, number, date } = useI18n()
  const { business } = useBusiness()
  const running = Date.parse(c.finalAt) > Date.now()
  const row = (label: string, g: { customers: number; visited: number }) => (
    <li>
      <span>
        {label}
        <small>{t('campaign.visitedOf', { visited: g.visited, customers: g.customers })}</small>
      </span>
      <strong>{number(g.customers ? (g.visited / g.customers) * 100 : 0, 1)}%</strong>
    </li>
  )
  return (
    <Card title={t('campaign.comparison')}>
      <ul className="rows">
        {row(t('campaign.groupMessage'), c.messaged)}
        {row(t('campaign.groupControl'), c.control)}
      </ul>
      <p>{running ? t('campaign.verdictWait', { date: date(c.finalAt, business.timezone) }) : t(`verdict.${c.verdict}`)}</p>
      <p className="hint">{t('campaign.comparisonHint', { days })}</p>
    </Card>
  )
}

function EditCampaign({ draft, onSaved }: { draft: Draft & { id: string }; onSaved: () => void }) {
  const { t } = useI18n()
  const templates = useApi<{ templates: Template[] }>('/campaigns/templates')
  const segments = useApi<{ segments: Segment[] }>('/growth/segments')
  const { name, channel, rules, content, scheduledAt, controlPercent } = draft
  return (
    <>
      <PageHead title={t('campaign.edit')} back={{ to: '/campaigns', label: t('nav.campaigns') }} />
      <Load {...templates}>
        {(d) => <CampaignEditor id={draft.id} initial={{ name, channel, rules, content, scheduledAt, controlPercent }} templates={d.templates} segments={segments.data?.segments ?? []} onSaved={onSaved} />}
      </Load>
    </>
  )
}

export function TemplatesPage() {
  const { t } = useI18n()
  const { business } = useBusiness()
  const data = useApi<{ templates: Template[] }>('/campaigns/templates')
  const [editing, setEditing] = useState<Template | null>(null)
  const { busy, error, run } = useAction()
  return (
    <>
      <PageHead title={t('nav.campaigns')}>
        <Button onClick={() => setEditing({ id: '', name: '', kind: 'campaign', content: { [business.defaultLanguage]: { subject: '', body: '' } } })}>{t('templates.new')}</Button>
      </PageHead>
      <CampaignTabs current="templates" />
      <div className="stack-lg">
        {editing && (
          <form
            className="card stack"
            onSubmit={(e) => {
              e.preventDefault()
              const { id, name, kind, content } = editing
              void run(async () => {
                await (id ? api.put(`/campaigns/templates/${id}`, { name, kind, content }) : api.post('/campaigns/templates', { name, kind, content }))
                setEditing(null)
                data.reload()
              })
            }}
          >
            <TextField label={t('field.name')} value={editing.name} maxLength={100} onChange={(e) => setEditing({ ...editing, name: e.target.value })} required />
            <ContentEditor content={editing.content} channel="email" onChange={(content) => setEditing({ ...editing, content })} />
            <ErrorNotice error={error} />
            <div className="actions">
              <Button type="submit" busy={busy}>
                {t('common.save')}
              </Button>
              <Button variant="secondary" onClick={() => setEditing(null)}>
                {t('common.back')}
              </Button>
            </div>
          </form>
        )}
        <Load {...data}>
          {(d) =>
            d.templates.length === 0 ? (
              <Empty>{t('templates.none')}</Empty>
            ) : (
              <Card>
                <ul className="rows">
                  {d.templates.map((x) => (
                    <li key={x.id}>
                      <span>
                        <strong>{x.name}</strong>
                        <small className="clip">{(x.content[business.defaultLanguage] ?? Object.values(x.content)[0])?.body}</small>
                      </span>
                      <span className="actions">
                        <Button variant="secondary" aria-label={`${t('common.edit')}: ${x.name}`} onClick={() => setEditing(x)}>
                          {t('common.edit')}
                        </Button>
                        <Button
                          variant="quiet"
                          busy={busy}
                          aria-label={`${t('common.delete')}: ${x.name}`}
                          onClick={() =>
                            void run(async () => {
                              await api.delete(`/campaigns/templates/${x.id}`)
                              data.reload()
                            })
                          }
                        >
                          {t('common.delete')}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )
          }
        </Load>
      </div>
    </>
  )
}

export function OutboxPage() {
  const { t, dateTime } = useI18n()
  const { business } = useBusiness()
  const data = useApi<{ messages: (MessageSummary & { customerId: string; customerName: string; nextAttemptAt: string | null })[] }>('/campaigns/outbox')
  const { busy, error, run } = useAction()
  return (
    <>
      <PageHead title={t('nav.campaigns')}>
        <Button
          variant="secondary"
          busy={busy}
          onClick={() =>
            void run(async () => {
              await api.post('/campaigns/process')
              data.reload()
            })
          }
        >
          {t('outbox.run')}
        </Button>
      </PageHead>
      <CampaignTabs current="outbox" />
      <div className="stack-lg">
        <Notice>{t('outbox.simulated')}</Notice>
        <ErrorNotice error={error} />
        <Load {...data}>
          {(d) =>
            d.messages.length === 0 ? (
              <Empty>{t('messages.none')}</Empty>
            ) : (
              <Card>
                <ul className="rows">
                  {d.messages.map((m) => (
                    <li key={m.id}>
                      <span>
                        <Link to={`/customers/${m.customerId}`}>{m.customerName}</Link>
                        <small>
                          {t(`kind.${m.kind}`)} · {t(`channel.${m.channel}`)} · {dateTime(m.createdAt, business.timezone)}
                        </small>
                      </span>
                      <span>
                        <MessageStatus status={m.status} reason={m.reason} />
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )
          }
        </Load>
      </div>
    </>
  )
}
