import { useState } from 'react'
import { api } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import type { CustomerLoyaltyData, Reward } from '../lib/types'
import { CopyLink } from './CopyLink'
import { Button, Card, Confirm, Dialog, ErrorNotice, Notice, TextField } from './ui'

export function CustomerLoyalty({ customerId }: { customerId: string }) {
  const { t, tx, number, date } = useI18n()
  const { business, can } = useBusiness()
  const data = useApi<CustomerLoyaltyData>(`/loyalty/customers/${customerId}`)
  const { busy, error, run } = useAction()
  // One id per opened dialog: pressing twice, or again after a lost answer, still counts once.
  const [redeeming, setRedeeming] = useState<{ reward: Reward; requestId: string } | null>(null)
  const [adjusting, setAdjusting] = useState<string | null>(null)
  const [replacing, setReplacing] = useState(false)
  const [given, setGiven] = useState<string | null>(null)
  const d = data.data
  if (!d || (!d.active && d.entries.length === 0)) return null
  const signed = (n: number) => (n > 0 ? `+${number(n)}` : `−${number(-n)}`)
  return (
    <Card title={t('loyalty.title')}>
      <div className="stack">
        <p className="big">
          <strong>{number(d.balance)}</strong> {t('loyalty.points')}
        </p>
        {d.expiresAt && <p className="hint">{t('loyalty.expires', { date: date(d.expiresAt, business.timezone) })}</p>}
        {given && <Notice tone="good">{t('loyalty.given', { reward: given })}</Notice>}
        {!d.active && <p className="hint">{t('loyalty.paused')}</p>}
        {d.active && d.rewards.length > 0 && (
          <ul className="rows">
            {d.rewards.map((r) => (
              <li key={r.id}>
                <span>
                  {r.name}
                  <small>{t('loyalty.cost', { n: r.points })}</small>
                </span>
                {d.balance >= r.points ? (
                  can('loyalty.redeem') && (
                    <Button variant="secondary" aria-label={`${t('loyalty.redeem')}: ${r.name}`} onClick={() => setRedeeming({ reward: r, requestId: crypto.randomUUID() })}>
                      {t('loyalty.redeem')}
                    </Button>
                  )
                ) : (
                  <small>{t('loyalty.missing', { n: r.points - d.balance })}</small>
                )}
              </li>
            ))}
          </ul>
        )}
        {d.cardUrl && <CopyLink label={t('loyalty.card')} hint={t('loyalty.cardHint')} url={d.cardUrl} />}
        {d.referralUrl && <CopyLink label={t('loyalty.referralLink')} hint={d.invited > 0 ? t('loyalty.invited', { n: d.invited }) : undefined} url={d.referralUrl} />}
        {d.entries.length > 0 && (
          <details>
            <summary>{t('loyalty.history')}</summary>
            <ul className="rows">
              {d.entries.map((e) => (
                <li key={e.id}>
                  <span>
                    {tx(`loyaltyEntry.${e.kind}`)}
                    <small>
                      {date(e.createdAt, business.timezone)}
                      {e.note && ` · ${e.note}`}
                    </small>
                  </span>
                  <strong>{signed(e.points)}</strong>
                </li>
              ))}
            </ul>
          </details>
        )}
        {d.active && can('loyalty.adjust') && (
          <div className="actions">
            <Button variant="quiet" onClick={() => setAdjusting(crypto.randomUUID())}>
              {t('loyalty.adjust')}
            </Button>
            <Button variant="quiet" onClick={() => setReplacing(true)}>
              {t('loyalty.replaceCard')}
            </Button>
          </div>
        )}
      </div>
      {redeeming && (
        <Confirm
          title={`${t('loyalty.redeem')}: ${redeeming.reward.name}`}
          body={<p>{t('loyalty.redeemBody', { n: redeeming.reward.points, left: number(d.balance - redeeming.reward.points) })}</p>}
          confirm={t('loyalty.redeem')}
          busy={busy}
          error={error}
          onClose={() => setRedeeming(null)}
          onConfirm={() =>
            void run(() => api.post(`/loyalty/customers/${customerId}/redeem`, { rewardId: redeeming.reward.id, requestId: redeeming.requestId })).then((ok) => {
              data.reload()
              if (!ok) return
              setGiven(redeeming.reward.name)
              setRedeeming(null)
            })
          }
        />
      )}
      {replacing && (
        <Confirm
          title={t('loyalty.replaceCard')}
          body={t('loyalty.replaceCardBody')}
          confirm={t('loyalty.replaceCard')}
          busy={busy}
          error={error}
          onClose={() => setReplacing(false)}
          onConfirm={() =>
            void run(() => api.post(`/loyalty/customers/${customerId}/card/replace`)).then((ok) => {
              if (!ok) return
              setReplacing(false)
              data.reload()
            })
          }
        />
      )}
      {adjusting && (
        <Dialog title={t('loyalty.adjust')} onClose={() => setAdjusting(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              void run(() => api.post(`/loyalty/customers/${customerId}/adjust`, { points: Number(f.get('points')), note: f.get('note'), requestId: adjusting })).then((ok) => {
                if (!ok) return
                setAdjusting(null)
                data.reload()
              })
            }}
          >
            <TextField label={t('loyalty.pointsField')} name="points" type="number" min={-100000} max={100000} hint={t('loyalty.adjustHint')} required />
            <TextField label={t('loyalty.reason')} name="note" minLength={3} maxLength={200} required />
            <ErrorNotice error={error} />
            <div className="actions end">
              <Button variant="secondary" onClick={() => setAdjusting(null)}>
                {t('common.back')}
              </Button>
              <Button type="submit" busy={busy}>
                {t('common.save')}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </Card>
  )
}
