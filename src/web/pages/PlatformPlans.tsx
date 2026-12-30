import { useState } from 'react'
import { MODULES, type ModuleKey } from '../../shared/modules'
import { PAID_PLANS, PLAN_MODULES, type CatalogEntry } from '../../shared/plans'
import { toCents, toEuro, usePrice } from '../components/plans'
import { Badge, Button, Card, Check, ErrorNotice, Load, Notice, SelectField, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'

type Entry = CatalogEntry & { businesses: number }
type Trial = { plan: (typeof PAID_PLANS)[number] | null; days: number }

export function PlatformPlans() {
  const { t } = useI18n()
  const data = useApi<{ plans: Entry[]; trial: Trial }>('/platform/plans')
  return (
    <Load {...data}>
      {(d) => (
        <div className="stack-lg">
          <Notice>{t('catalog.intro')}</Notice>
          {d.plans.map((p) => (
            <PlanForm key={`${p.plan}${p.revision}`} p={p} onSaved={data.reload} />
          ))}
          <TrialForm key={`${d.trial.plan}${d.trial.days}`} trial={d.trial} onSaved={data.reload} />
        </div>
      )}
    </Load>
  )
}

function PlanForm({ p, onSaved }: { p: Entry; onSaved: () => void }) {
  const { t, number } = useI18n()
  const price = usePrice()
  const [open, setOpen] = useState(false)
  const [modules, setModules] = useState<ModuleKey[]>(p.modules.filter((m) => PLAN_MODULES.includes(m)))
  const { busy, error, run } = useAction()
  const free = p.plan === 'free'
  const limit = (f: FormData, key: string) => {
    const v = f.get(key) as string
    return v.trim() === '' ? null : Number(v)
  }
  return (
    <Card
      title={t(`plan.${p.plan}`)}
      action={
        <Button variant="quiet" aria-expanded={open} aria-label={`${t('catalog.edit')}: ${t(`plan.${p.plan}`)}`} onClick={() => setOpen(!open)}>
          {t('catalog.edit')}
        </Button>
      }
    >
      <p>
        {price(p.priceMonth, 'month')}
        {p.priceYear !== null && ` · ${price(p.priceYear, 'year')}`} {!p.offered && <Badge tone="warn">{t('catalog.hidden')}</Badge>}
      </p>
      <p className="hint">
        {[
          p.customers === null ? t('plan.no.customers') : t('plan.up.customers', { max: number(p.customers) }),
          p.members === null ? t('plan.no.members') : t('plan.up.members', { max: number(p.members) }),
          p.messagesPerMonth === null ? t('plan.no.messagesPerMonth') : t('plan.up.messagesPerMonth', { max: number(p.messagesPerMonth) }),
        ].join(' · ')}
      </p>
      <p className="hint">{t('catalog.used', { n: p.businesses })}</p>
      {open && (
        <form
          className="row-form stack"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            void run(() =>
              api.put(`/platform/plans/${p.plan}`, {
                priceMonth: free ? 0 : (toCents(f.get('priceMonth') as string) ?? 0),
                priceYear: free ? null : toCents(f.get('priceYear') as string),
                customers: limit(f, 'customers'),
                members: limit(f, 'members'),
                messagesPerMonth: limit(f, 'messagesPerMonth'),
                modules,
                offered: f.get('offered') === 'on',
                revision: p.revision,
              }),
            ).then((ok) => ok && onSaved())
          }}
        >
          {!free && (
            <div className="cols">
              <TextField label={t('catalog.priceMonth')} name="priceMonth" type="number" min={0} max={100000} step="0.01" defaultValue={toEuro(p.priceMonth)} error={error?.fields.priceMonth} required />
              <TextField label={t('catalog.priceYear')} name="priceYear" type="number" min={0} max={1000000} step="0.01" defaultValue={toEuro(p.priceYear)} hint={t('catalog.priceYearHint')} error={error?.fields.priceYear} />
            </div>
          )}
          <div className="cols">
            <TextField label={t('plan.limit.customers')} name="customers" type="number" min={1} max={10000000} defaultValue={p.customers ?? ''} error={error?.fields.customers} />
            <TextField label={t('plan.limit.members')} name="members" type="number" min={1} max={10000000} defaultValue={p.members ?? ''} error={error?.fields.members} />
            <TextField label={t('catalog.messages')} name="messagesPerMonth" type="number" min={0} max={10000000} defaultValue={p.messagesPerMonth ?? ''} error={error?.fields.messagesPerMonth} />
          </div>
          <p className="hint">{t('catalog.limitHint')}</p>
          <fieldset>
            <legend>{t('catalog.modules')}</legend>
            <div className="checks">
              {PLAN_MODULES.map((m) => (
                <Check key={m} label={MODULES[m].name} checked={modules.includes(m)} onChange={(e) => setModules(e.target.checked ? [...modules, m] : modules.filter((x) => x !== m))} />
              ))}
            </div>
            {error?.fields.modules && <p className="field-error">{t('field.module_needs_other')}</p>}
          </fieldset>
          <Check name="offered" label={t('catalog.offered')} hint={t('catalog.offeredHint')} defaultChecked={p.offered} />
          {p.businesses > 0 && <Notice tone="warn">{t('catalog.effect', { n: p.businesses })}</Notice>}
          <ErrorNotice error={error} />
          <div className="actions">
            <Button type="submit" busy={busy}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      )}
    </Card>
  )
}

function TrialForm({ trial, onSaved }: { trial: Trial; onSaved: () => void }) {
  const { t } = useI18n()
  const [plan, setPlan] = useState<string>(trial.plan ?? '')
  const { busy, error, run } = useAction()
  return (
    <Card title={t('trial.title')}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const days = Number(new FormData(e.currentTarget).get('days') ?? trial.days)
          void run(() => api.put('/platform/trial', { plan: plan || null, days })).then((ok) => ok && onSaved())
        }}
      >
        <p className="hint">
          {t('trial.hint')} {t('trial.once')}
        </p>
        <div className="cols">
          <SelectField label={t('trial.start')} value={plan} onChange={(e) => setPlan(e.target.value)}>
            <option value="">{t('plan.pilot')}</option>
            {PAID_PLANS.map((p) => (
              <option key={p} value={p}>
                {t('trial.of', { plan: t(`plan.${p}`) })}
              </option>
            ))}
          </SelectField>
          {plan && <TextField label={t('trial.days')} name="days" type="number" min={1} max={365} defaultValue={trial.days} required />}
        </div>
        <ErrorNotice error={error} />
        <div className="actions">
          <Button type="submit" busy={busy}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Card>
  )
}
