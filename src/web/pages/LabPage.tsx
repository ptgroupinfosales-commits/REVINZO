import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { CHANNELS } from '../../shared/constants'
import type { LabAction } from '../../shared/domain/lab-schema'
import { LAB_COLORS, labIntent, type LabMessage, type LabRefusal, type LabResult, type LabState } from '../../shared/domain/lab'
import { MODULES, type ModuleKey } from '../../shared/modules'
import { Badge, Button, Card, ErrorNotice, Load, Notice, Tabs, TextArea, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'

const VIEWS = ['bookings', 'started', 'inbox', 'wallet', 'channels', 'brand'] as const
type View = (typeof VIEWS)[number]
const SHOWS: Record<View, ModuleKey[]> = { bookings: ['confirm', 'fill'], started: ['recovery'], inbox: ['inbox', 'assistant'], wallet: ['wallet'], channels: ['channel'], brand: ['whitelabel'] }

interface Props {
  s: LabState
  busy: boolean
  act: (a: LabAction) => Promise<boolean>
}

/** Simulations of modules that are not built. Everybody in here is invented. */
export function LabPage() {
  const { t } = useI18n()
  const [params] = useSearchParams()
  const view = VIEWS.find((v) => v === params.get('show')) ?? 'bookings'
  const data = useApi<{ state: LabState }>('/lab')
  const [result, setResult] = useState<LabResult | null>(null)
  const { busy, error, run } = useAction()
  const act = (a: LabAction) => run(async () => setResult(await api.post<LabResult>('/lab', a)))
  const body = { bookings: Bookings, started: Started, inbox: Inbox, wallet: Wallet, channels: Channels, brand: Brand }[view]
  const Body = body
  return (
    <div className="stack lab">
      <Notice
        tone="warn"
        action={
          <Button variant="secondary" busy={busy} onClick={() => void act({ type: 'reset' })}>
            {t('lab.reset')}
          </Button>
        }
      >
        {t('lab.notice')}
      </Notice>
      <Tabs current={view} items={VIEWS.map((v) => ({ key: v, to: `/settings/lab?show=${v}`, label: t(`lab.view.${v}`) }))} />
      <p className="hint">
        {SHOWS[view].map((k) => MODULES[k].name).join(', ')}. {t(`lab.about.${view}`)} {t(`lab.needs.${view}`)}
      </p>
      <div role="status" className="lab-result">
        {result?.refused ? <Refused reason={result.refused} /> : result && result.sent > 0 && <Notice tone="good">{t('lab.sent', { n: result.sent })}</Notice>}
        <ErrorNotice error={error} />
      </div>
      <Load {...data}>{(d) => <Body s={result?.state ?? d.state} busy={busy} act={act} />}</Load>
    </div>
  )
}

function Refused({ reason }: { reason: LabRefusal }) {
  const { t } = useI18n()
  return <Notice>{t(`lab.refused.${reason}`)}</Notice>
}

const nameOf = (s: LabState, id: string | null) => s.people.find((p) => p.id === id)?.name ?? ''
const at = (hour: number) => `${String(hour).padStart(2, '0')}:00`

function Bookings({ s, busy, act }: Props) {
  const { t } = useI18n()
  return (
    <>
      <Card
        title={t('lab.tomorrow')}
        action={
          s.bookings.some((b) => b.status === 'booked') && (
            <Button busy={busy} onClick={() => void act({ type: 'confirm.ask' })}>
              {t('lab.askConfirm')}
            </Button>
          )
        }
      >
        <ul className="rows">
          {s.bookings.map((b) => {
            const label = `${at(b.hour)} ${t(`lab.service.${b.service}`)}`
            return (
              <li key={b.id} className="top">
                <span>
                  <strong>{label}</strong>
                  <small>{b.person ? nameOf(s, b.person) : t('lab.nobody')}</small>
                </span>
                <span className="actions">
                  <Badge tone={b.status === 'confirmed' || b.status === 'filled' ? 'good' : b.status === 'free' ? 'bad' : 'neutral'}>{t(`lab.booking.${b.status}`)}</Badge>
                  {b.status === 'asked' &&
                    [true, false].map((yes) => (
                      <Button key={String(yes)} variant="secondary" busy={busy} aria-label={`${t(yes ? 'lab.answerYes' : 'lab.answerNo')}: ${label}`} onClick={() => void act({ type: 'confirm.reply', booking: b.id, yes })}>
                        {t(yes ? 'lab.answerYes' : 'lab.answerNo')}
                      </Button>
                    ))}
                  {b.status === 'free' && (
                    <Button busy={busy} aria-label={`${t('lab.offer')}: ${label}`} onClick={() => void act({ type: 'fill.offer', booking: b.id })}>
                      {t('lab.offer')}
                    </Button>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      </Card>
      {s.offers.length > 0 && (
        <Card title={t('lab.offers')}>
          <ul className="rows">
            {s.offers.map((o) => (
              <li key={o.id}>
                <span>
                  {nameOf(s, o.person)}
                  <small>{at(s.bookings.find((b) => b.id === o.booking)!.hour)}</small>
                </span>
                <span className="actions">
                  {o.status === 'sent' ? (
                    <Button variant="secondary" busy={busy} aria-label={`${t('lab.accept')}: ${nameOf(s, o.person)}`} onClick={() => void act({ type: 'fill.accept', offer: o.id })}>
                      {t('lab.accept')}
                    </Button>
                  ) : (
                    <Badge tone={o.status === 'accepted' ? 'good' : 'neutral'}>{t(`lab.offer.${o.status}`)}</Badge>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title={t('lab.waiting')}>
        {s.waiting.length === 0 && <p>{t('lab.nobody')}</p>}
        <ul className="rows">
          {s.waiting.map((w) => (
            <li key={`${w.person}${w.service}`}>
              <span>
                {nameOf(s, w.person)}
                <small>{t(`lab.service.${w.service}`)}</small>
              </span>
              {!s.people.find((p) => p.id === w.person)!.offers && <Badge>{t('lab.noOffers')}</Badge>}
            </li>
          ))}
        </ul>
      </Card>
    </>
  )
}

function Started({ s, busy, act }: Props) {
  const { t } = useI18n()
  return (
    <Card title={t('lab.view.started')}>
      <ul className="rows">
        {s.started.map((x) => (
          <li key={x.id} className="top">
            <span>
              {nameOf(s, x.person)}
              <small>{t(`lab.service.${x.service}`)}</small>
              {!s.people.find((p) => p.id === x.person)!.offers && <small>{t('lab.noOffers')}</small>}
            </span>
            <span className="actions">
              <Badge tone={x.status === 'booked' ? 'good' : 'neutral'}>{t(`lab.started.${x.status}`)}</Badge>
              {x.status !== 'booked' && (
                <>
                  <Button busy={busy} aria-label={`${t('lab.remind')}: ${nameOf(s, x.person)}`} onClick={() => void act({ type: 'recovery.remind', started: x.id })}>
                    {t('lab.remind')}
                  </Button>
                  <Button variant="secondary" busy={busy} aria-label={`${t('lab.finish')}: ${nameOf(s, x.person)}`} onClick={() => void act({ type: 'recovery.finish', started: x.id })}>
                    {t('lab.finish')}
                  </Button>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Inbox({ s, busy, act }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState<string | null>(null)
  const show = (person: string, unread: boolean) => {
    setOpen(open === person ? null : person)
    if (unread && open !== person) void act({ type: 'inbox.read', person })
  }
  return (
    <Card title={t('lab.view.inbox')}>
      <ul className="rows">
        {s.threads.map((th) => (
          <li key={th.person} className="top">
            <span>
              {nameOf(s, th.person)}
              <small>{t(`channel.${s.people.find((p) => p.id === th.person)!.channel}`)}</small>
            </span>
            <span className="actions">
              {th.unread && <Badge tone="warn">{t('lab.unread')}</Badge>}
              <Button variant="secondary" aria-expanded={open === th.person} aria-label={`${t('lab.open')}: ${nameOf(s, th.person)}`} onClick={() => show(th.person, th.unread)}>
                {t('lab.open')}
              </Button>
            </span>
            {open === th.person && (
              <div className="row-form stack">
                {th.messages.map((m, i) => (
                  <div key={i} className="message">
                    <small>{m.from === 'customer' ? nameOf(s, th.person) : s.brand.name}</small>
                    <Text m={m} name={nameOf(s, th.person)} />
                  </div>
                ))}
                <Reply key={th.messages.length} messages={th.messages} name={nameOf(s, th.person)} busy={busy} onSend={(text) => act({ type: 'inbox.reply', person: th.person, text })} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Text({ m, name }: { m: LabMessage; name: string }) {
  const { t } = useI18n()
  if (!m.key) return <>{m.text}</>
  return <>{t(`lab.message.${m.key}`, { name: name.split(' ')[0]!, time: at(m.hour ?? 0), service: m.service ? t(`lab.service.${m.service}`) : '' })}</>
}

/** The draft is only put into the field. A person reads it, changes it and sends it. */
function Reply({ messages, name, busy, onSend }: { messages: LabMessage[]; name: string; busy: boolean; onSend: (text: string) => Promise<boolean> }) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        void onSend(text)
      }}
    >
      <TextArea label={t('lab.reply')} hint={t('lab.replyHint')} value={text} maxLength={300} rows={3} required onChange={(e) => setText(e.target.value)} />
      <div className="actions">
        <Button type="submit" busy={busy}>
          {t('lab.send')}
        </Button>
        <Button variant="secondary" onClick={() => setText(t(`lab.draft.${labIntent(messages)}`, { name: name.split(' ')[0]! }))}>
          {t('lab.suggest')}
        </Button>
      </div>
      <p className="hint">{t('lab.suggestHint')}</p>
    </form>
  )
}

function Wallet({ s, busy, act }: Props) {
  const { t, number } = useI18n()
  return (
    <Card title={t('lab.view.wallet')}>
      <ul className="rows">
        {s.people.slice(0, 4).map((p) => {
          const pass = s.passes.find((x) => x.person === p.id)
          return (
            <li key={p.id} className="top">
              <span>
                {p.name}
                {pass && <small>{t('lab.passVersion', { n: pass.version })}</small>}
              </span>
              {!pass && (
                <Button variant="secondary" busy={busy} aria-label={`${t('lab.issue')}: ${p.name}`} onClick={() => void act({ type: 'wallet.issue', person: p.id })}>
                  {t('lab.issue')}
                </Button>
              )}
              {pass && (
                <Button variant="secondary" busy={busy} aria-label={`${t('lab.addPoints')}: ${p.name}`} onClick={() => void act({ type: 'wallet.points', person: p.id, points: 10 })}>
                  {t('lab.addPoints')}
                </Button>
              )}
              {pass && (
                <div className="row-form">
                  <div className="pass" style={{ background: s.brand.color }}>
                    <strong>{s.brand.name}</strong>
                    <span>{p.name}</span>
                    <span className="big">
                      <strong>{number(pass.points)}</strong> {t('lab.points')}
                    </span>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function Channels({ s, busy, act }: Props) {
  const { t, number } = useI18n()
  return (
    <Card title={t('lab.view.channels')}>
      <ul className="status-bars month-bars">
        {CHANNELS.map((c) => {
          const { limit, used } = s.channels[c]
          return (
            <li key={c}>
              <span>{t(`channel.${c}`)}</span>
              <strong>{t('plan.usedOf', { used: number(used), max: number(limit) })}</strong>
              <span className="track" aria-hidden="true">
                <span className={used >= limit ? 'attention' : undefined} style={{ width: `${limit ? Math.min(100, (used / limit) * 100) : 100}%` }} />
              </span>
            </li>
          )
        })}
      </ul>
      <div className="cols">
        {CHANNELS.map((c) => (
          <TextField
            key={`${c}${s.channels[c].limit}`}
            label={t('lab.limit', { channel: t(`channel.${c}`) })}
            type="number"
            min={0}
            max={50}
            disabled={busy}
            defaultValue={s.channels[c].limit}
            onBlur={(e) => {
              const limit = Math.trunc(Number(e.target.value))
              if (e.target.value !== '' && limit !== s.channels[c].limit && limit >= 0 && limit <= 50) void act({ type: 'channel.limit', channel: c, limit })
            }}
          />
        ))}
      </div>
    </Card>
  )
}

function Brand({ s, busy, act }: Props) {
  const { t } = useI18n()
  const [name, setName] = useState(s.brand.name)
  const [color, setColor] = useState(s.brand.color)
  return (
    <Card title={t('lab.view.brand')}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void act({ type: 'brand.set', name, color })
        }}
      >
        <TextField label={t('lab.brandName')} value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} />
        <fieldset className="chips">
          <legend>{t('lab.color')}</legend>
          {LAB_COLORS.map((c, i) => (
            <label key={c} className="chip">
              <input type="radio" name="color" checked={color === c} onChange={() => setColor(c)} />
              <span>
                <i className="swatch" style={{ background: c }} aria-hidden="true" />
                {t('lab.colorNumber', { n: i + 1 })}
              </span>
            </label>
          ))}
        </fieldset>
        <div className="actions">
          <Button type="submit" busy={busy}>
            {t('common.save')}
          </Button>
        </div>
      </form>
      <h3 className="section-title">{t('lab.preview')}</h3>
      <div className="pass" style={{ background: color }}>
        <strong>{name}</strong>
        <span>{t('lab.previewText')}</span>
      </div>
    </Card>
  )
}
