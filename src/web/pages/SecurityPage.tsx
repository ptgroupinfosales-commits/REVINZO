import { useState } from 'react'
import { Link } from 'react-router'
import type { Role } from '../../shared/constants'
import { VerifyNotice } from '../components/email'
import { ReauthDialog, SecurityCards } from '../components/security'
import { Logo, SignOut } from '../components/Shell'
import { Badge, Button, Card, Confirm, ErrorNotice, Load, Notice, PageHead, SelectField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness, useSession } from '../lib/session'

/** The server refuses everything in this business until the person has set it up; other businesses stay open. */
export function TwoStepNeededPage() {
  const { t } = useI18n()
  const { me, refresh } = useSession()
  const { busy, error, run } = useAction()
  const business = me!.business!
  return (
    <div className="public wide">
      <header>
        <Logo />
        <SignOut />
      </header>
      <main className="stack-lg">
        <PageHead title={t('twoStep.title')} />
        <Notice tone="warn">{t('twoStep.neededBody', { business: business.name })}</Notice>
        <VerifyNotice />
        {me!.businesses.length > 1 && (
          <SelectField
            label={t('settings.switch')}
            value={business.id}
            disabled={busy}
            onChange={(e) =>
              void run(async () => {
                await api.post('/auth/switch', { tenantId: e.target.value })
                await refresh()
              })
            }
          >
            {me!.businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </SelectField>
        )}
        <ErrorNotice error={error} />
        <SecurityCards onChange={() => void refresh()} />
      </main>
    </div>
  )
}

interface SecurityData {
  periodDays: number
  required: boolean
  members: { id: string; name: string; role: Role; twoStep: boolean }[]
  events: { id: string; action: string; actorType: string; actorName: string | null; createdAt: string }[]
  failedSignIns: { id: string; name: string; count: number; lastAt: string }[]
}

export function BusinessSecurity() {
  const { t, tx, dateTime } = useI18n()
  const { me, business } = useBusiness()
  const data = useApi<SecurityData>('/business/security')
  const [dialog, setDialog] = useState<'on' | 'off' | null>(null)
  const { busy, error, run } = useAction()
  return (
    <Load {...data}>
      {(d) => {
        const without = d.members.filter((m) => !m.twoStep).length
        return (
          <div className="stack-lg">
            <Card title={t('security.team')} action={<Badge tone={d.required ? 'good' : 'neutral'}>{t(d.required ? 'security.required' : 'security.optional')}</Badge>}>
              <div className="stack">
                <p>{t('twoStep.body')}</p>
                <ul className="rows">
                  {d.members.map((m) => (
                    <li key={m.id}>
                      <span>
                        <strong>{m.name}</strong>
                        <small>{t(`role.${m.role}`)}</small>
                      </span>
                      <Badge tone={m.twoStep ? 'good' : 'warn'}>{t(m.twoStep ? 'twoStep.on' : 'twoStep.off')}</Badge>
                    </li>
                  ))}
                </ul>
                {!d.required && !me.user.twoStep && (
                  <p className="hint">
                    {t('error.two_step_own_first')} <Link to="/settings/account">{t('twoStep.setUp')}</Link>
                  </p>
                )}
                <div className="actions">
                  <Button variant="secondary" disabled={!d.required && !me.user.twoStep} onClick={() => setDialog(d.required ? 'off' : 'on')}>
                    {t(d.required ? 'security.makeOptional' : 'security.makeRequired')}
                  </Button>
                </div>
              </div>
            </Card>
            <Card title={t('security.failed')}>
              <p className="hint">{t('security.failedHint', { n: d.periodDays })}</p>
              {d.failedSignIns.length === 0 ? (
                <p>{t('security.failedNone')}</p>
              ) : (
                <ul className="rows">
                  {d.failedSignIns.map((f) => (
                    <li key={f.id}>
                      <span>
                        <strong>{f.name}</strong>
                        <small>{t('security.lastTime', { date: dateTime(f.lastAt, business.timezone) })}</small>
                      </span>
                      <strong>{f.count}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={t('security.events')}>
              <p className="hint">{t('security.eventsHint', { n: d.periodDays })}</p>
              {d.events.length === 0 ? (
                <p>{t('security.eventsNone')}</p>
              ) : (
                <ul className="rows">
                  {d.events.map((e) => (
                    <li key={e.id}>
                      <span>
                        {tx(`audit.${e.action}`, e.action)}
                        <small>{e.actorName ?? tx(`actor.${e.actorType}`, t('actor.system'))}</small>
                      </span>
                      <small>{dateTime(e.createdAt, business.timezone)}</small>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            {dialog === 'on' && (
              <Confirm
                title={t('security.makeRequired')}
                body={without > 0 ? t('security.requireBody', { n: without }) : t('security.requireBodyAll')}
                confirm={t('security.makeRequired')}
                busy={busy}
                error={error}
                onClose={() => setDialog(null)}
                onConfirm={() =>
                  void run(async () => {
                    await api.put('/business/two-step-rule', { required: true })
                    data.reload()
                  }).then((ok) => ok && setDialog(null))
                }
              />
            )}
            {dialog === 'off' && (
              <ReauthDialog
                title={t('security.makeOptional')}
                body={t('security.optionalBody')}
                confirm={t('security.makeOptional')}
                danger
                withCode
                onClose={() => setDialog(null)}
                onSubmit={async (v) => {
                  await api.put('/business/two-step-rule', { ...v, required: false })
                  setDialog(null)
                  data.reload()
                }}
              />
            )}
          </div>
        )
      }}
    </Load>
  )
}
