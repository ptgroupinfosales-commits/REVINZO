import { lazy, Suspense, useEffect, useState } from 'react'
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider, useRouteError } from 'react-router'
import { Logo, Shell, SignOut } from './components/Shell'
import { Button, ButtonLink, Notice } from './components/ui'
import { useI18n } from './lib/i18n'
import { useSession } from './lib/session'
import { setTestAccessHandler } from './lib/api'

const InvitePage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.InvitePage })))
const LoginPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.LoginPage })))
const SignupPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.SignupPage })))
const emailPage = (name: Exclude<keyof typeof import('./pages/EmailPages'), 'default'>) => lazy(() => import('./pages/EmailPages').then((m) => ({ default: m[name] })))
const ConfirmSignupPage = emailPage('ConfirmSignupPage')
const ForgotPasswordPage = emailPage('ForgotPasswordPage')
const ResetPasswordPage = emailPage('ResetPasswordPage')
const VerifyEmailPage = emailPage('VerifyEmailPage')
const LostCodePage = emailPage('LostCodePage')
const AdminSetupPage = emailPage('AdminSetupPage')
const RecoverPage = emailPage('RecoverPage')
const MailboxPage = emailPage('MailboxPage')
const TestAccessPage = emailPage('TestAccessPage')
const CustomerPage = lazy(() => import('./pages/CustomerPages').then((m) => ({ default: m.CustomerPage })))
const CustomersPage = lazy(() => import('./pages/CustomerPages').then((m) => ({ default: m.CustomersPage })))
const DuplicatesPage = lazy(() => import('./pages/CustomerPages').then((m) => ({ default: m.DuplicatesPage })))
const EditCustomerPage = lazy(() => import('./pages/CustomerPages').then((m) => ({ default: m.EditCustomerPage })))
const ImportDetailPage = lazy(() => import('./pages/CustomerPages').then((m) => ({ default: m.ImportDetailPage })))
const ImportPage = lazy(() => import('./pages/CustomerPages').then((m) => ({ default: m.ImportPage })))
const NewCustomerPage = lazy(() => import('./pages/CustomerPages').then((m) => ({ default: m.NewCustomerPage })))
const OnboardingPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OnboardingPage })))
const OverviewPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })))
const FeedbackPage = lazy(() => import('./pages/PublicPages').then((m) => ({ default: m.FeedbackPage })))
const ConsentPage = lazy(() => import('./pages/PublicPages').then((m) => ({ default: m.ConsentPage })))
const PreferencesPage = lazy(() => import('./pages/PublicPages').then((m) => ({ default: m.PreferencesPage })))
const BookingRequestPage = lazy(() => import('./pages/PublicPages').then((m) => ({ default: m.BookingRequestPage })))
const RequestsPage = lazy(() => import('./pages/RequestsPage').then((m) => ({ default: m.RequestsPage })))
const QrLandingPage = lazy(() => import('./pages/PublicPages').then((m) => ({ default: m.QrLandingPage })))
const CampaignsPage = lazy(() => import('./pages/CampaignPages').then((m) => ({ default: m.CampaignsPage })))
const NewCampaignPage = lazy(() => import('./pages/CampaignPages').then((m) => ({ default: m.NewCampaignPage })))
const CampaignPage = lazy(() => import('./pages/CampaignPages').then((m) => ({ default: m.CampaignPage })))
const TemplatesPage = lazy(() => import('./pages/CampaignPages').then((m) => ({ default: m.TemplatesPage })))
const OutboxPage = lazy(() => import('./pages/CampaignPages').then((m) => ({ default: m.OutboxPage })))
const GrowthPage = lazy(() => import('./pages/GrowthPages').then((m) => ({ default: m.GrowthPage })))
const SegmentsPage = lazy(() => import('./pages/GrowthPages').then((m) => ({ default: m.SegmentsPage })))
const CarePage = lazy(() => import('./pages/GrowthPages').then((m) => ({ default: m.CarePage })))
const FeedbackListPage = lazy(() => import('./pages/GrowthPages').then((m) => ({ default: m.FeedbackListPage })))
const LoyaltyPage = lazy(() => import('./pages/LoyaltyPage').then((m) => ({ default: m.LoyaltyPage })))
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const BusinessesPage = lazy(() => import('./pages/BusinessesPage').then((m) => ({ default: m.BusinessesPage })))
const CardPage = lazy(() => import('./pages/PublicPages').then((m) => ({ default: m.CardPage })))
const QrPage = lazy(() => import('./pages/QrPage').then((m) => ({ default: m.QrPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPages').then((m) => ({ default: m.SettingsPage })))
const AccountPage = lazy(() => import('./pages/SettingsPages').then((m) => ({ default: m.AccountPage })))
const TwoStepNeededPage = lazy(() => import('./pages/SecurityPage').then((m) => ({ default: m.TwoStepNeededPage })))
const ResellerPage = lazy(() => import('./pages/ResellerPage').then((m) => ({ default: m.ResellerPage })))
const PlatformPage = lazy(() => import('./pages/PlatformPage').then((m) => ({ default: m.PlatformPage })))

// The page most visits start with comes along while the session is still being asked for.
if (location.pathname === '/') void import('./pages/OverviewPage').catch(() => undefined)

const Loading = () => {
  const { t } = useI18n()
  return (
    <p className="loading" role="status">
      {t('common.loading')}
    </p>
  )
}
const Pages = () => (
  <Suspense fallback={<Loading />}>
    <Outlet />
  </Suspense>
)

/** On TEST everything waits for the code of the testers, public pages included. */
function Root() {
  const [closed, setClosed] = useState(false)
  useEffect(() => setTestAccessHandler(() => setClosed(true)), [])
  return <Suspense fallback={<Loading />}>{closed ? <TestAccessPage /> : <Outlet />}</Suspense>
}

/** Decides which part of the app a visitor may see. The server enforces it; this only avoids dead ends. */
function Gate({ need }: { need: 'guest' | 'user' | 'business' | 'platform' | 'reseller' }) {
  const { me, failed, refresh } = useSession()
  const { t } = useI18n()
  if (me === undefined) {
    return failed ? (
      <div className="center">
        <Notice tone="bad" action={<Button variant="secondary" onClick={() => void refresh()}>{t('common.retry')}</Button>}>
          {t('error.offline')}
        </Notice>
      </div>
    ) : (
      <Loading />
    )
  }
  if (need === 'guest') return me ? <Navigate to="/" replace /> : <Pages />
  if (!me) return <Navigate to="/login" replace />
  if (need === 'user') return <Pages />
  if (need === 'platform') return me.user.isPlatformAdmin ? <Pages /> : <Navigate to="/" replace />
  if (need === 'reseller') return me.reseller ? <Pages /> : <Navigate to="/" replace />
  if (!me.business || me.business.status === 'suspended') {
    if (!me.business && me.user.isPlatformAdmin) return <Navigate to="/platform" replace />
    if (!me.business && me.reseller) return <Navigate to="/reseller" replace />
    return (
      <div className="center">
        <Logo />
        <Notice tone="warn">{t(me.business ? 'error.business_suspended' : 'error.no_business')}</Notice>
        <Link to="/account" className="tap">{t('settings.account')}</Link>
        <SignOut />
      </div>
    )
  }
  if (me.business.twoStepNeeded) return <Suspense fallback={<Loading />}><TwoStepNeededPage /></Suspense>
  // A different business is a different app: remount everything.
  return <Shell key={me.business.id} />
}

function NotFound() {
  const { t } = useI18n()
  return (
    <div className="center">
      <h1>{t('error.not_found')}</h1>
      <ButtonLink to="/">{t('common.home')}</ButtonLink>
    </div>
  )
}
function Crash() {
  const { t } = useI18n()
  console.error(useRouteError())
  return (
    <div className="center">
      <h1>{t('error.generic')}</h1>
      <Button onClick={() => location.reload()}>{t('common.retry')}</Button>
    </div>
  )
}

const router = createBrowserRouter([
  {
    element: <Root />,
    errorElement: <Crash />,
    children: [
      {
        element: <Pages />,
        children: [
          { path: '/q/:code', element: <QrLandingPage /> },
          { path: '/u/:token', element: <PreferencesPage /> },
          { path: '/f/:token', element: <FeedbackPage /> },
          { path: '/p/:token', element: <CardPage /> },
          { path: '/b/:token', element: <BookingRequestPage /> },
          { path: '/c/:token', element: <ConsentPage /> },
          { path: '/invite/:token', element: <InvitePage /> },
          { path: '/confirm-signup/:token', element: <ConfirmSignupPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
          { path: '/reset-password/:token', element: <ResetPasswordPage /> },
          { path: '/verify-email/:token', element: <VerifyEmailPage /> },
          { path: '/lost-code', element: <LostCodePage /> },
          { path: '/recover/:token', element: <RecoverPage /> },
          { path: '/admin-setup', element: <AdminSetupPage /> },
          { path: '/mailbox', element: <MailboxPage /> },
        ],
      },
      {
        element: <Gate need="guest" />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/signup', element: <SignupPage /> },
        ],
      },
      { element: <Gate need="user" />, children: [{ path: '/account', element: <AccountPage /> }] },
      { element: <Gate need="platform" />, children: [{ path: '/platform/:section?', element: <PlatformPage /> }] },
      { element: <Gate need="reseller" />, children: [{ path: '/reseller', element: <ResellerPage /> }] },
      {
        element: <Gate need="business" />,
        children: [
          {
            element: <Pages />,
            children: [
              { path: '/', element: <OverviewPage /> },
              { path: '/onboarding', element: <OnboardingPage /> },
              { path: '/customers', element: <CustomersPage /> },
              { path: '/customers/requests', element: <RequestsPage /> },
              { path: '/customers/new', element: <NewCustomerPage /> },
              { path: '/customers/duplicates', element: <DuplicatesPage /> },
              { path: '/customers/import', element: <ImportPage /> },
              { path: '/customers/import/:id', element: <ImportDetailPage /> },
              { path: '/customers/:id', element: <CustomerPage /> },
              { path: '/customers/:id/edit', element: <EditCustomerPage /> },
              { path: '/growth', element: <GrowthPage /> },
              { path: '/growth/segments', element: <SegmentsPage /> },
              { path: '/growth/care', element: <CarePage /> },
              { path: '/growth/feedback', element: <FeedbackListPage /> },
              { path: '/growth/loyalty', element: <LoyaltyPage /> },
              { path: '/growth/reports', element: <ReportsPage /> },
              { path: '/businesses', element: <BusinessesPage /> },
              { path: '/campaigns', element: <CampaignsPage /> },
              { path: '/campaigns/new', element: <NewCampaignPage /> },
              { path: '/campaigns/templates', element: <TemplatesPage /> },
              { path: '/campaigns/outbox', element: <OutboxPage /> },
              { path: '/campaigns/:id', element: <CampaignPage /> },
              { path: '/qr', element: <QrPage /> },
              { path: '/settings/:section?', element: <SettingsPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
])

export const App = () => <RouterProvider router={router} />
