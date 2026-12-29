import { useState } from 'react'
import { Link } from 'react-router'
import { renderSVG } from 'uqr'
import type { Channel } from '../../shared/constants'
import type { QrConfig } from '../../shared/settings'
import { QrImage } from '../components/QrImage'
import { Badge, Button, Card, Check, Empty, ErrorNotice, Load, Notice, PageHead, TextArea, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { Checkin } from '../lib/types'

interface QrData {
  code: string
  url: string
  published: boolean
  config: QrConfig
}

function download(url: string, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([renderSVG(url, { ecc: 'M', border: 4, pixelSize: 20 })], { type: 'image/svg+xml' }))
  link.download = `${name}.svg`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function QrPage() {
  const { t } = useI18n()
  const { can } = useBusiness()
  const data = useApi<QrData>('/qr')
  const [copied, setCopied] = useState(false)
  return (
    <>
      <PageHead title={t('nav.qr')} />
      <div className="split">
        <div className="stack-lg">
          <Checkins />
          {can('qr.write') && data.data && <QrForm key={data.data.code} data={data.data} onSaved={data.reload} />}
        </div>
        <Load {...data}>
          {(d) => (
            <Card title={t('qr.code')} action={<Badge tone={d.published ? 'good' : 'neutral'}>{t(d.published ? 'qr.published' : 'qr.hidden')}</Badge>}>
              <div className="stack">
                <QrImage value={d.url} label={t('qr.imageLabel')} />
                <p className="hint">{t('qr.permanent')}</p>
                <a href={d.url} target="_blank" rel="noopener noreferrer" className="wrap">
                  {d.url}
                </a>
                <div className="actions">
                  <Button onClick={() => download(d.url, `revinzo-qr-${d.code}`)}>{t('qr.download')}</Button>
                  <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(d.url).then(() => setCopied(true))}>
                    {t(copied ? 'common.copied' : 'common.copyLink')}
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </Load>
      </div>
    </>
  )
}

function Checkins() {
  const { t, dateTime } = useI18n()
  const { business } = useBusiness()
  const data = useApi<{ checkins: Checkin[] }>('/qr/checkins')
  const { busy, error, run } = useAction()
  const [result, setResult] = useState<{ pending?: Channel[]; blocked?: Channel[] }>({})
  const act = (path: string, body = {}) =>
    void run(async () => {
      setResult({})
      setResult(await api.post<{ pending?: Channel[]; blocked?: Channel[] }>(path, body))
      data.reload()
    })
  return (
    <Card
      title={t('qr.checkins')}
      action={
        <Button variant="quiet" onClick={data.reload}>
          {t('common.refresh')}
        </Button>
      }
    >
      <p className="hint">{t('qr.checkinsHint')}</p>
      <ErrorNotice error={error} />
      {result.pending && result.pending.length > 0 && <Notice>{t('qr.pending')}</Notice>}
      {result.blocked && result.blocked.length > 0 && <Notice tone="warn">{t('qr.blocked', { channels: result.blocked.map((c) => t(`channel.${c}`)).join(', ') })}</Notice>}
      <Load {...data}>
        {(d) =>
          d.checkins.length === 0 ? (
            <Empty>{t('qr.noCheckins')}</Empty>
          ) : (
            <ul className="rows">
              {d.checkins.map((c) => (
                <li key={c.id} className="top">
                  <span>
                    <strong>
                      {c.firstName} {c.lastName}
                    </strong>
                    <small>{[c.phone, c.email].filter(Boolean).join(' · ')}</small>
                    <small>
                      {dateTime(c.createdAt, business.timezone)} · {c.marketingChannels.length ? t('qr.optedIn', { channels: c.marketingChannels.map((x) => t(`channel.${x}`)).join(', ') }) : t('qr.noOptIn')}
                    </small>
                    {c.invitedBy && <small>{t('qr.invitedBy', { name: c.invitedBy })}</small>}
                    {c.matches.map((m) => (
                      <small key={m.id}>
                        {t('qr.match')} <Link to={`/customers/${m.id}`}>{m.name}</Link>
                      </small>
                    ))}
                  </span>
                  <span className="actions">
                    {c.matches.length === 0 ? (
                      <Button busy={busy} onClick={() => act(`/qr/checkins/${c.id}/confirm`, { customerId: null })}>
                        {t('qr.addCustomer')}
                      </Button>
                    ) : (
                      c.matches.map((m) => (
                        <Button key={m.id} busy={busy} onClick={() => act(`/qr/checkins/${c.id}/confirm`, { customerId: m.id })}>
                          {t('qr.link', { name: m.name })}
                        </Button>
                      ))
                    )}
                    <Button variant="quiet" busy={busy} onClick={() => act(`/qr/checkins/${c.id}/dismiss`)}>
                      {t('qr.dismiss')}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </Load>
    </Card>
  )
}

function QrForm({ data, onSaved }: { data: QrData; onSaved: () => void }) {
  const { t } = useI18n()
  const [config, setConfig] = useState(data.config)
  const [published, setPublished] = useState(data.published)
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  const set = (change: Partial<QrConfig>) => {
    setSaved(false)
    setConfig({ ...config, ...change })
  }
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault()
        void run(async () => {
          await api.put('/qr', { published, config })
          onSaved()
        }).then(setSaved)
      }}
    >
      <h2>{t('qr.page')}</h2>
      <Check
        checked={published}
        onChange={(e) => {
          setSaved(false)
          setPublished(e.target.checked)
        }}
        label={t('qr.publish')}
        hint={t('qr.publishHint')}
      />
      <TextField label={t('qr.headline')} value={config.headline} maxLength={120} onChange={(e) => set({ headline: e.target.value })} />
      <TextArea label={t('qr.description')} value={config.description} maxLength={600} onChange={(e) => set({ description: e.target.value })} />
      <TextArea label={t('qrPage.hours')} value={config.openingHours} maxLength={400} onChange={(e) => set({ openingHours: e.target.value })} />
      <Check checked={config.showBooking} onChange={(e) => set({ showBooking: e.target.checked })} label={t('qr.showBooking')} hint={t('qr.showBookingHint')} />
      <Check checked={config.showCheckin} onChange={(e) => set({ showCheckin: e.target.checked })} label={t('qr.showCheckin')} />
      <ErrorNotice error={error} />
      {saved && <Notice tone="good">{t('common.saved')}</Notice>}
      <div className="actions">
        <Button type="submit" busy={busy}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  )
}
