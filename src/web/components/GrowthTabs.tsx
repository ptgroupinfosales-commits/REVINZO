import { useI18n } from '../lib/i18n'
import { useBusiness } from '../lib/session'
import { Tabs } from './ui'

export function GrowthTabs({ current }: { current: string }) {
  const { t } = useI18n()
  const { can, has } = useBusiness()
  return (
    <Tabs
      current={current}
      items={[
        { key: 'contact', to: '/growth', label: t('growth.contact') },
        { key: 'segments', to: '/growth/segments', label: t('growth.segments') },
        ...(can('care.read') && has('care') ? [{ key: 'care', to: '/growth/care', label: t('growth.care') }] : []),
        ...(can('loyalty.read') && has('loyalty') ? [{ key: 'loyalty', to: '/growth/loyalty', label: t('loyalty.title') }] : []),
        ...(can('feedback.manage') && has('feedback') ? [{ key: 'feedback', to: '/growth/feedback', label: t('feedback.title') }] : []),
        ...(has('analytics') ? [{ key: 'reports', to: '/growth/reports', label: t('reports.title') }] : []),
      ]}
    />
  )
}
