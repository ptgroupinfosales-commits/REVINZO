import { useState } from 'react'
import { CopyLink } from '../components/CopyLink'
import { ReauthDialog } from '../components/security'
import { Badge, Button, Card, Confirm, ErrorNotice, Load, Notice, SelectField, TextField } from '../components/ui'
import { api, ApiFailure } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { ResellerBusinesses, type ResellerBusiness } from './ResellerPage'

interface Reseller {
  id: string
  name: string
  code: string
  status: 'active' | 'suspended'
  commissionPercent: number
  commissionMonths: number
}
interface Detail extends Reseller {
  total: number
  businesses: ResellerBusiness[]
  users: { id: string; name: string; email: string; twoStep: boolean }[]
}

export function PlatformResellers() {
  const { t } = useI18n()
  const data = useApi<{ resellers: (Reseller & { businesses: number })[] }>('/platform/resellers')
  const [open, setOpen] = useState<string | null>(null)
  return (
    <Load {...data}>
      {(d) => (
        <div className="stack-lg">
          <Notice>{t('resellers.intro')}</Notice>
          <Card title={t('resellers.title')}>
            {d.resellers.length === 0 && <p>{t('resellers.none')}</p>}
            <ul className="rows">
              {d.resellers.map((r) => (
                <li key={r.id} className="top">
                  <span>
                    <strong>{r.name}</strong>
                    <small>{t('resellers.terms', { n: r.businesses, percent: r.commissionPercent, months: r.commissionMonths })}</small>
                  </span>
                  <span className="actions">
                    <Badge tone={r.status === 'active' ? 'good' : 'bad'}>{t(`tenant.${r.status}`)}</Badge>
                    <Button variant="quiet" aria-expanded={open === r.id} aria-label={`${t('platform.manage')}: ${r.name}`} onClick={() => setOpen(open === r.id ? null : r.id)}>
                      {t('platform.manage')}
                    </Button>
                  </span>
                  {open === r.id && <Manage id={r.id} onChange={data.reload} />}
                </li>
              ))}
            </ul>
          </Card>
          <Card title={t('resellers.add')}>
            <ResellerForm onSaved={data.reload} />
          </Card>
        </div>
      )}
    </Load>
  )
}

function ResellerForm({ r, onSaved }: { r?: Reseller; onSaved: () => void }) {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        const form = e.currentTarget
        const f = Object.fromEntries(new FormData(form)) as Record<string, string>
        const body = { name: f.name, status: f.status ?? 'active', commissionPercent: Number(f.percent), commissionMonths: Number(f.months) }
        void run(() => (r ? api.put(`/platform/resellers/${r.id}`, body) : api.post('/platform/resellers', body))).then((ok) => {
          if (!ok) return
          if (!r) form.reset()
          onSaved()
        })
      }}
    >
      <TextField label={t('resellers.name')} name="name" maxLength={100} defaultValue={r?.name} required />
      <div className="cols">
        <TextField label={t('resellers.percent')} name="percent" type="number" min={0} max={100} defaultValue={r?.commissionPercent ?? 20} required />
        <TextField label={t('resellers.months')} name="months" type="number" min={0} max={120} defaultValue={r?.commissionMonths ?? 12} required />
        {r && (
          <SelectField label={t('field.status')} name="status" defaultValue={r.status}>
            <option value="active">{t('tenant.active')}</option>
            <option value="suspended">{t('tenant.suspended')}</option>
          </SelectField>
        )}
      </div>
      <ErrorNotice error={error} />
      <div className="actions">
        <Button type="submit" busy={busy}>
          {t(r ? 'common.save' : 'common.add')}
        </Button>
      </div>
    </form>
  )
}

function Manage({ id, onChange }: { id: string; onChange: () => void }) {
  const { t, money } = useI18n()
  const data = useApi<Detail>(`/platform/resellers/${id}`)
  const people = useAction()
  const [email, setEmail] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [emailError, setEmailError] = useState<string>()
  const changed = () => {
    data.reload()
    onChange()
  }
  return (
    <div className="row-form stack-lg">
      <Load {...data}>
        {(r) => (
          <>
            <ResellerForm key={`${r.name}${r.status}`} r={r} onSaved={changed} />
            <div className="stack">
              <CopyLink label={t('reseller.linkLabel')} url={`${location.origin}/signup?reseller=${r.code}`} />
              <div>
                <Button variant="quiet" onClick={() => setReplacing(true)}>
                  {t('resellers.newLink')}
                </Button>
              </div>
            </div>
            <section className="stack">
              <h3>{t('resellers.users')}</h3>
              <p className="hint">{t('resellers.usersHint')}</p>
              {r.users.length > 0 && (
                <ul className="rows">
                  {r.users.map((u) => (
                    <li key={u.id}>
                      <span>
                        {u.name}
                        <small>{u.email}</small>
                      </span>
                      <span className="actions">
                        {!u.twoStep && <Badge tone="warn">{t('resellers.noTwoStep')}</Badge>}
                        <Button variant="quiet" busy={people.busy} aria-label={`${t('common.remove')}: ${u.name}`} onClick={() => void people.run(() => api.delete(`/platform/resellers/${id}/users/${u.id}`)).then((ok) => ok && changed())}>
                          {t('common.remove')}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  setEmailError(undefined)
                  setAdding(true)
                }}
              >
                <TextField label={t('field.email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={emailError} required />
                <Button type="submit" variant="secondary">
                  {t('common.add')}
                </Button>
              </form>
              <ErrorNotice error={people.error} />
            </section>
            <section className="stack">
              <h3>{t('platform.tab.businesses')}</h3>
              <ResellerBusinesses businesses={r.businesses} />
              <p className="hint">{t('resellers.total', { price: money(r.total) })}</p>
            </section>
            {adding && (
              <ReauthDialog
                title={t('resellers.users')}
                body={t('resellers.confirmUser', { email })}
                confirm={t('common.add')}
                withCode
                onClose={() => setAdding(false)}
                onSubmit={async (v) => {
                  try {
                    await api.post(`/platform/resellers/${id}/users`, { ...v, email })
                  } catch (e) {
                    // About the address, not the password: show it at that field.
                    const code = e instanceof ApiFailure ? e.fields.email : undefined
                    if (!code) throw e
                    setAdding(false)
                    setEmailError(code)
                    return
                  }
                  setAdding(false)
                  setEmail('')
                  changed()
                }}
              />
            )}
            {replacing && (
              <Confirm
                title={t('resellers.newLink')}
                body={t('resellers.newLinkBody')}
                confirm={t('resellers.newLink')}
                busy={people.busy}
                error={people.error}
                onClose={() => setReplacing(false)}
                onConfirm={() =>
                  void people.run(() => api.post(`/platform/resellers/${id}/code`)).then((ok) => {
                    if (!ok) return
                    setReplacing(false)
                    data.reload()
                  })
                }
              />
            )}
          </>
        )}
      </Load>
    </div>
  )
}
