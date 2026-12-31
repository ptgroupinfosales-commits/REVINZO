import { useState } from 'react'
import { useI18n } from '../lib/i18n'
import { Button, TextField } from './ui'

/** The link stays visible, because not every browser may copy by itself. */
export function CopyLink({ label, url, hint }: { label: string; url: string; hint?: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  return (
    <div className="stack">
      <TextField label={label} hint={hint} value={url} readOnly onFocus={(e) => e.target.select()} />
      <div className="actions">
        <Button variant="secondary" aria-label={`${t('common.copyLink')}: ${label}`} onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true), () => undefined)}>
          {t(copied ? 'common.copied' : 'common.copyLink')}
        </Button>
      </div>
    </div>
  )
}
