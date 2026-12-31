import { useState } from 'react'
import { Link } from 'react-router'
import { GrowthTabs } from '../components/GrowthTabs'
import { Badge, Button, Card, Check, ErrorNotice, Load, Notice, PageHead, TextField } from '../components/ui'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { LoyaltyData, Reward } from '../lib/types'

export function LoyaltyPage() {
  const { t, number } = useI18n()
  const { can, has } = useBusiness()
  const data = useApi<LoyaltyData>('/loyalty')
  const editable = can('settings.write')
  return (
    <>
      <PageHead title={t('nav.growth')} />
      <GrowthTabs current="loyalty" />
      <Load {...data}>
        {(d) => (
          <div className="stack-lg">
            <p>{t('loyalty.intro')}</p>
            {d.totals.members > 0 && (
              <div className="stats">
                <Figure label={t('loyalty.members')} value={number(d.totals.members)} />
                <Figure label={t('loyalty.open')} value={number(d.totals.open)} />
                <Figure label={t('loyalty.rewardsGiven')} value={number(d.totals.rewards)} />
              </div>
            )}
            <div className="split">
              <div className="stack-lg">
                <ProgramForm key={JSON.stringify(d.program)} data={d} editable={editable} onSaved={data.reload} />
                <Card title={t('loyalty.rewards')}>
                  <div className="stack">
                    <p className="hint">{t('loyalty.rewardsHint')}</p>
                    {d.rewards.map((r) => (
                      <RewardRow key={r.id} reward={r} editable={editable} onSaved={data.reload} />
                    ))}
                    {editable && <RewardRow key={`new${d.rewards.length}`} editable onSaved={data.reload} />}
                  </div>
                </Card>
              </div>
              <div className="stack-lg">
                {has('referral') && d.referrals.invited > 0 && (
                  <Card title={t('loyalty.referrals')}>
                    <p>{t('loyalty.referralResult', { invited: d.referrals.invited, visited: d.referrals.visited, referrers: d.referrals.referrers })}</p>
                  </Card>
                )}
                {d.top.length > 0 && (
                  <Card title={t('loyalty.top')}>
                    <ul className="rows">
                      {d.top.map((c) => (
                        <li key={c.id}>
                          <Link to={`/customers/${c.id}`}>{c.name}</Link>
                          <strong>{number(c.points)}</strong>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
              </div>
            </div>
          </div>
        )}
      </Load>
    </>
  )
}

const Figure = ({ label, value }: { label: string; value: string }) => (
  <div className="stat">
    <span>{label}</span>
    <strong>{value}</strong>
  </div>
)

function ProgramForm({ data, editable, onSaved }: { data: LoyaltyData; editable: boolean; onSaved: () => void }) {
  const { t } = useI18n()
  const { has } = useBusiness()
  const p = data.program
  const { busy, error, run } = useAction()
  const save = (active: boolean, form: HTMLFormElement) => {
    const f = new FormData(form)
    void run(() => api.put('/loyalty/program', { active, pointsPerVisit: Number(f.get('visit')), referralPoints: Number(f.get('referral') ?? p.referralPoints), expireMonths: Number(f.get('expire')) })).then((ok) => ok && onSaved())
  }
  return (
    <Card title={t('loyalty.program')} action={<Badge tone={p.active ? 'good' : 'neutral'}>{t(p.active ? 'care.on' : 'care.off')}</Badge>}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const turnOff = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'off'
          save(!turnOff, e.currentTarget)
        }}
      >
        <fieldset className="stack" disabled={!editable}>
          <TextField label={t('loyalty.perVisit')} name="visit" type="number" min={1} max={1000} defaultValue={p.pointsPerVisit} required />
          {has('referral') && <TextField label={t('loyalty.perReferral')} name="referral" type="number" min={0} max={10000} defaultValue={p.referralPoints} hint={t('loyalty.perReferralHint')} required />}
          <TextField label={t('loyalty.expireMonths')} name="expire" type="number" min={0} max={60} defaultValue={p.expireMonths ?? 0} hint={t('loyalty.expireHint')} required />
        </fieldset>
        <p className="hint">{t('loyalty.startsNow')}</p>
        <ErrorNotice error={error} />
        {editable ? (
          <div className="actions">
            <Button type="submit" busy={busy}>
              {t(p.active ? 'common.save' : 'loyalty.start')}
            </Button>
            {p.active && (
              <Button type="submit" value="off" variant="secondary" busy={busy}>
                {t('loyalty.stop')}
              </Button>
            )}
          </div>
        ) : (
          <p className="hint">{t('settings.ownerOnly')}</p>
        )}
      </form>
    </Card>
  )
}

function RewardRow({ reward, editable, onSaved }: { reward?: Reward; editable: boolean; onSaved: () => void }) {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  const [saved, setSaved] = useState(false)
  return (
    <form
      className="service-row"
      onChange={() => setSaved(false)}
      onSubmit={(e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        const body = { name: f.get('name'), points: Number(f.get('points')), active: reward ? f.has('active') : true }
        void run(() => (reward ? api.put(`/loyalty/rewards/${reward.id}`, body) : api.post('/loyalty/rewards', body))).then((ok) => {
          if (!ok) return
          setSaved(true)
          onSaved()
        })
      }}
    >
      <TextField label={t(reward ? 'loyalty.reward' : 'loyalty.newReward')} name="name" defaultValue={reward?.name} maxLength={100} disabled={!editable} required />
      <TextField label={t('loyalty.pointsField')} name="points" type="number" min={1} max={100000} defaultValue={reward?.points} disabled={!editable} required />
      {editable && (
        <Button type="submit" variant="secondary" busy={busy}>
          {t(reward ? 'common.save' : 'common.add')}
        </Button>
      )}
      {reward && <Check name="active" defaultChecked={reward.active} disabled={!editable} label={t('loyalty.offered')} />}
      {error && <ErrorNotice error={error} />}
      {saved && reward && <Notice tone="good">{t('common.saved')}</Notice>}
    </form>
  )
}
