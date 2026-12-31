import { useState, type FormEvent } from 'react'
import { api, type ApiFailure } from '../lib/api'
import { useAction, useApi } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { QrImage } from './QrImage'
import { Badge, Button, Card, Dialog, ErrorNotice, Load, Notice, TextField } from './ui'

/** Shown once the server says that the password was right and a code is needed as well. */
export const needsCode = (error: ApiFailure | null): boolean => error?.code === 'code_required' || error?.code === 'code_invalid'

export function CodeField({ error }: { error: ApiFailure | null }) {
  const { t } = useI18n()
  return <TextField label={t('twoStep.code')} name="code" autoComplete="one-time-code" maxLength={40} hint={t('twoStep.codeHint')} error={error?.fields.code} autoFocus required />
}

const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
  return { password: f.password!, ...(f.code ? { code: f.code } : {}), ...(f.name === undefined ? {} : { name: f.name }) }
}

/** Asks for the password, and for a code when the account uses two-step sign-in. */
export function ReauthDialog({ title, body, nameToType, confirm, danger, withCode, onSubmit, onClose }: {
  title: string
  body: string
  /** The person must type this to continue. */
  nameToType?: string
  confirm: string
  danger?: boolean
  withCode: boolean
  onSubmit: (v: { password: string; code?: string; name?: string }) => Promise<unknown>
  onClose: () => void
}) {
  const { t } = useI18n()
  const { me } = useSession()
  const { busy, error, run } = useAction()
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="stack" onSubmit={(e) => void run(() => onSubmit(values(e)))}>
        <p>{body}</p>
        <input type="text" name="" autoComplete="username" value={me?.user.email ?? ''} readOnly hidden />
        {nameToType && <TextField label={t('closeBusiness.type', { name: nameToType })} name="name" autoComplete="off" error={error?.fields.name} required />}
        <TextField label={t('field.password')} name="password" type="password" autoComplete="current-password" required />
        {withCode && <TextField label={t('twoStep.code')} name="code" autoComplete="one-time-code" maxLength={40} hint={t('twoStep.codeHint')} required />}
        <ErrorNotice error={error} />
        <div className="actions end">
          <Button variant="secondary" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy}>
            {confirm}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

interface SecurityState {
  sessions: { current: boolean; createdAt: string; lastSeenAt: string }[]
  twoStep: boolean
  recoveryCodes: number
  /** Someone asked to switch two-step sign-in off without a code; works from this moment. */
  recoveryFrom: string | null
}
export const useSecurity = () => useApi<SecurityState>('/auth/security')

export function SecurityCards({ onChange }: { onChange?: () => void }) {
  const { t, date, dateTime } = useI18n()
  const { me } = useSession()
  const data = useSecurity()
  const [dialog, setDialog] = useState<'on' | 'off' | null>(null)
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const enable = useAction()
  const others = useAction()
  return (
    <Load {...data}>
      {(d) => (
        <>
          <Card title={t('twoStep.title')} action={<Badge tone={d.twoStep ? 'good' : 'neutral'}>{t(d.twoStep ? 'twoStep.on' : 'twoStep.off')}</Badge>}>
            <div className="stack">
              <p>{t('twoStep.body')}</p>
              {d.recoveryFrom && (
                <Notice
                  tone="bad"
                  action={
                    <Button
                      variant="secondary"
                      busy={others.busy}
                      onClick={() =>
                        void others.run(async () => {
                          await api.post('/auth/recovery/cancel')
                          data.reload()
                        })
                      }
                    >
                      {t('recover.cancel')}
                    </Button>
                  }
                >
                  {t('recover.pending', { date: dateTime(d.recoveryFrom) })}
                </Notice>
              )}
              {codes && (
                <Notice tone="warn">
                  <strong>{t('twoStep.saveCodes')}</strong>
                  <ul className="codes">
                    {codes.map((c) => (
                      <li key={c}>
                        <code>{c}</code>
                      </li>
                    ))}
                  </ul>
                  {onChange && <Button onClick={onChange}>{t('twoStep.saved')}</Button>}
                </Notice>
              )}
              {d.twoStep && !codes && <p className="hint">{t('twoStep.codesLeft', { n: d.recoveryCodes })}</p>}
              {setup && (
                <form
                  className="stack"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const code = new FormData(e.currentTarget).get('code')
                    void enable.run(async () => {
                      setCodes((await api.post<{ recoveryCodes: string[] }>('/auth/two-step/enable', { code })).recoveryCodes)
                      setSetup(null)
                      data.reload()
                    })
                  }}
                >
                  <p>{t('twoStep.scan')}</p>
                  <QrImage value={setup.uri} label={t('twoStep.scan')} />
                  <p className="wrap">
                    {t('twoStep.key')} <code>{setup.secret}</code>
                  </p>
                  <CodeField error={enable.error} />
                  <ErrorNotice error={enable.error?.fields.code ? null : enable.error} />
                  <div className="actions">
                    <Button type="submit" busy={enable.busy}>
                      {t('twoStep.turnOn')}
                    </Button>
                    <Button variant="secondary" onClick={() => setSetup(null)}>
                      {t('common.back')}
                    </Button>
                  </div>
                </form>
              )}
              {d.twoStep && me?.user.isPlatformAdmin && <p className="hint">{t('twoStep.adminHint')}</p>}
              {!setup && !(d.twoStep && me?.user.isPlatformAdmin) && (
                <div className="actions">
                  <Button variant="secondary" onClick={() => setDialog(d.twoStep ? 'off' : 'on')}>
                    {t(d.twoStep ? 'twoStep.turnOff' : 'twoStep.setUp')}
                  </Button>
                </div>
              )}
            </div>
            {dialog && (
              <ReauthDialog
                title={t(dialog === 'on' ? 'twoStep.setUp' : 'twoStep.turnOff')}
                body={t(dialog === 'on' ? 'twoStep.confirmOn' : 'twoStep.confirmOff')}
                confirm={t(dialog === 'on' ? 'twoStep.setUp' : 'twoStep.turnOff')}
                danger={dialog === 'off'}
                withCode={dialog === 'off'}
                onClose={() => setDialog(null)}
                onSubmit={async (v) => {
                  if (dialog === 'on') setSetup(await api.post('/auth/two-step/setup', v))
                  else await api.post('/auth/two-step/disable', v)
                  setCodes(null)
                  setDialog(null)
                  data.reload()
                }}
              />
            )}
          </Card>
          <Card title={t('devices.title')}>
            <p className="hint">{t('devices.hint')}</p>
            <ul className="rows">
              {d.sessions.map((s) => (
                <li key={s.createdAt}>
                  <span>
                    <strong>{t('devices.since', { date: date(s.createdAt) })}</strong>
                    <small>{t('devices.lastUsed', { date: date(s.lastSeenAt) })}</small>
                  </span>
                  {s.current && <Badge tone="good">{t('devices.current')}</Badge>}
                </li>
              ))}
            </ul>
            <ErrorNotice error={others.error} />
            {d.sessions.length > 1 && (
              <div className="actions">
                <Button
                  variant="secondary"
                  busy={others.busy}
                  onClick={() =>
                    void others.run(async () => {
                      await api.post('/auth/sessions/end-others')
                      data.reload()
                    })
                  }
                >
                  {t('devices.endOthers')}
                </Button>
              </div>
            )}
          </Card>
        </>
      )}
    </Load>
  )
}

export function CloseBusinessCard() {
  const { t } = useI18n()
  const { me, refresh } = useSession()
  const security = useSecurity()
  const [open, setOpen] = useState(false)
  return (
    <Card title={t('closeBusiness.title')}>
      <div className="stack">
        <p>{t('closeBusiness.body')}</p>
        <div className="actions">
          <Button variant="danger" disabled={!security.data} onClick={() => setOpen(true)}>
            {t('closeBusiness.title')}
          </Button>
        </div>
      </div>
      {open && (
        <ReauthDialog
          title={t('closeBusiness.title')}
          body={t('closeBusiness.warning')}
          nameToType={me!.business!.name}
          confirm={t('closeBusiness.confirm')}
          danger
          withCode={security.data!.twoStep}
          onClose={() => setOpen(false)}
          onSubmit={async (v) => {
            await api.post('/business/delete', v)
            await refresh()
          }}
        />
      )}
    </Card>
  )
}
