import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { Link } from 'react-router'
import type { ApiFailure } from '../lib/api'
import { useI18n } from '../lib/i18n'

type Variant = 'primary' | 'secondary' | 'danger' | 'quiet'

export function Button({ variant = 'primary', busy, children, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button type={type} className={`btn btn-${variant}`} {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined}>
      {children}
    </button>
  )
}
export const ButtonLink = ({ to, variant = 'primary', children }: { to: string; variant?: Variant; children: ReactNode }) => (
  <Link to={to} className={`btn btn-${variant}`}>
    {children}
  </Link>
)

interface FieldProps {
  label: string
  hint?: ReactNode
  error?: string
}
/** Links label, hint and error to the control for assistive technology. */
function Field({ label, hint, error, children }: FieldProps & { children: (a: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode }) {
  const id = useId()
  const { tx } = useI18n()
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ')
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': described || undefined, 'aria-invalid': error ? true : undefined })}
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field-error" id={`${id}-error`}>
          {tx(`field.${error}`, tx('field.invalid'))}
        </p>
      )}
    </div>
  )
}
export const TextField = ({ label, hint, error, ...rest }: FieldProps & InputHTMLAttributes<HTMLInputElement>) => (
  <Field label={label} hint={hint} error={error}>
    {(a) => <input {...a} {...rest} />}
  </Field>
)
export const TextArea = ({ label, hint, error, ...rest }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <Field label={label} hint={hint} error={error}>
    {(a) => <textarea rows={4} {...a} {...rest} />}
  </Field>
)
export const SelectField = ({ label, hint, error, children, ...rest }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) => (
  <Field label={label} hint={hint} error={error}>
    {(a) => (
      <select {...a} {...rest}>
        {children}
      </select>
    )}
  </Field>
)
export const Check = ({ label, hint, ...rest }: { label: ReactNode; hint?: string } & InputHTMLAttributes<HTMLInputElement>) => (
  <label className="check">
    <input type="checkbox" {...rest} />
    <span>
      {label}
      {hint && <small>{hint}</small>}
    </span>
  </label>
)

export type Tone = 'neutral' | 'good' | 'warn' | 'bad'
export const Badge = ({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) => <span className={`badge badge-${tone}`}>{children}</span>

export const Notice = ({ tone = 'neutral', children, action }: { tone?: Tone; children: ReactNode; action?: ReactNode }) => (
  <div className={`notice notice-${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>
    <div>{children}</div>
    {action}
  </div>
)

export function ErrorNotice({ error }: { error: ApiFailure | null | undefined }) {
  const { tx } = useI18n()
  return error ? <Notice tone="bad">{tx(`error.${error.code}`)}</Notice> : null
}

export const Card = ({ title, action, children }: { title?: ReactNode; action?: ReactNode; children: ReactNode }) => (
  <section className="card">
    {title && (
      <div className="card-head">
        <h2>{title}</h2>
        {action}
      </div>
    )}
    {children}
  </section>
)

export const PageHead = ({ title, back, children }: { title: string; back?: { to: string; label: string }; children?: ReactNode }) => (
  <header className="page-head">
    <div>
      {back && (
        <Link className="back" to={back.to}>
          ← {back.label}
        </Link>
      )}
      <h1>{title}</h1>
    </div>
    {children && <div className="actions">{children}</div>}
  </header>
)

export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="empty">
    <p>{children}</p>
    {action}
  </div>
)

/** Loading and error states for a page or card. */
export function Load<T>({ data, error, reload, children }: { data: T | undefined; error?: ApiFailure; reload: () => void; children: (data: T) => ReactNode }) {
  const { t } = useI18n()
  if (data !== undefined) return <>{children(data)}</>
  if (error) {
    return (
      <div className="stack">
        <ErrorNotice error={error} />
        <div>
          <Button variant="secondary" onClick={reload}>
            {t('common.retry')}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <p className="loading" role="status">
      {t('common.loading')}
    </p>
  )
}

/** Native <dialog>: focus trap, Escape and focus return come from the browser. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose}>
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  )
}

export function Confirm({ title, body, confirm, danger, busy, error, onConfirm, onClose }: {
  title: string
  body: ReactNode
  confirm: string
  danger?: boolean
  busy?: boolean
  error?: ApiFailure | null
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="stack">
        <div>{body}</div>
        <ErrorNotice error={error} />
        <div className="actions end">
          <Button variant="secondary" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={onConfirm}>
            {confirm}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

export function Tabs({ items, current }: { items: { to: string; label: string; key: string }[]; current: string }) {
  const active = useRef<HTMLAnchorElement>(null)
  // On a phone the tabs scroll sideways; keep the current one in view.
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would take for a cleanup function.
    void active.current?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [current])
  return (
    <nav className="tabs">
      {items.map((i) => (
        <Link key={i.key} ref={i.key === current ? active : undefined} to={i.to} aria-current={i.key === current ? 'page' : undefined}>
          {i.label}
        </Link>
      ))}
    </nav>
  )
}
