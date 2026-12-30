import type { AppointmentStatus, BusinessType, CareKind, Channel, Country, Language, MessageKind, Purpose, Role, SyncMode } from '../../shared/constants'
import type { Group, Verdict } from '../../shared/domain/experiment'
import type { Freshness } from '../../shared/domain/schedule'
import type { CustomerSnapshot, SegmentRules } from '../../shared/domain/segments'
import type { MessageContent } from '../../shared/domain/templates'
import type { ModuleKey, ModuleStatus } from '../../shared/modules'
import type { Permission } from '../../shared/permissions'

export interface Me {
  user: { id: string; email: string; name: string; language: Language; isPlatformAdmin: boolean; twoStep: boolean; emailVerified: boolean }
  csrfToken: string
  /** Name of the reseller this person works for. */
  reseller: string | null
  businesses: { id: string; name: string; role: Role; status: string }[]
  business: null | {
    id: string
    name: string
    businessType: BusinessType
    country: Country
    timezone: string
    defaultLanguage: Language
    status: 'active' | 'suspended'
    onboarded: boolean
    syncMode: SyncMode
    role: Role
    permissions: Permission[]
    modules: Record<ModuleKey, boolean>
    sendingPaused: boolean
    sendingPausedByBusiness: boolean
    /** Whether simulations of modules that are not built can be tried here. */
    lab: boolean
    freshness: Freshness
    /** The business asks for two-step sign-in and this person has not set it up. */
    twoStepNeeded: boolean
  }
}

export interface Catalog {
  services: { id: string; name: string; returnIntervalDays: number | null; active: boolean }[]
  staff: { id: string; name: string; active: boolean }[]
}
export interface CustomerList {
  customers: CustomerSnapshot[]
  total: number
  page: number
  pageSize: number
  tags: { tag: string; count: number }[]
}
export interface MessageSummary {
  id: string
  kind: MessageKind
  channel: Channel
  status: string
  reason: string | null
  subject: string | null
  createdAt: string
}
export interface CustomerDetail {
  customer: CustomerSnapshot & { birthday: string | null; notes: string; source: string }
  appointments: {
    id: string
    startAt: string
    status: AppointmentStatus
    source: string
    serviceId: string | null
    staffId: string | null
    serviceName: string | null
    staffName: string | null
  }[]
  consents: { channel: Channel; purpose: Purpose; status: 'granted' | 'withdrawn'; updatedAt: string }[]
  consentEvents: { channel: Channel; purpose: Purpose; action: 'granted' | 'withdrawn'; source: string; evidence: string; createdAt: string; confirmedAt: string | null }[]
  /** Offers by email wait for the customer's own confirmation. */
  consentRequest: { createdAt: string; expiresAt: string } | null
  messages: MessageSummary[]
  feedback: { rating: number; comment: string; createdAt: string }[]
}
export interface Overview {
  periodDays: number
  generatedAt: string
  freshness: Freshness
  totalCustomers: number
  newCustomers: number
  newCustomersPrevious: number
  returningCustomers: number
  returningCustomersPrevious: number
  completedVisits: number
  completedVisitsPrevious: number
  due: number
  inactive: number
  booked: number
  active: number
  unresolved: number
  noVisits: number
  setup: { visits: boolean; consent: boolean; care: boolean; campaign: boolean; loyalty: boolean; booking: boolean; security: boolean }
  weeks: { from: string; to: string; visits: number }[]
  todo: { pendingCheckins: number; unresolvedBookings: number; openComplaints: number; bookingRequests: number }
}
export interface Recommendations {
  freshness: Freshness
  actionable: boolean
  countedAt: string
  total: number
  items: {
    customer: { id: string; firstName: string; lastName: string }
    retention: CustomerSnapshot['retention']
    channels: Channel[]
    action: 'rebook' | 'win_back' | 'ask_consent'
  }[]
}
export interface Segment {
  id: string
  name: string
  rules: SegmentRules
  count: number
}
export interface Template {
  id: string
  name: string
  kind: 'campaign' | CareKind
  content: MessageContent
}
export type CampaignStatus = 'draft' | 'pending_approval' | 'scheduled' | 'sending' | 'completed' | 'cancelled'
export interface CampaignSummary {
  id: string
  name: string
  channel: Channel
  status: CampaignStatus
  scheduledAt: string | null
  recipients: number
  sent: number
}
export interface CampaignDetail {
  campaign: { id: string; name: string; channel: Channel; rules: SegmentRules; content: MessageContent; scheduledAt: string | null; controlPercent: number; status: CampaignStatus }
  recipientCount: number
  controlCount: number
  recipients: { id: string; name: string; status: string | null; reason: string | null }[]
  statuses: { status: string; reason: string | null; count: number }[]
  results: { customersWithVisit: number; windowDays: number }
  comparison: null | { messaged: Group; control: Group; verdict: Verdict; differencePoints: number; finalAt: string }
}
export interface CampaignPreview {
  matched: number
  eligible: number
  excluded: Record<string, number>
  recipients: { id: string; name: string; status: string }[]
  message: { language: Language; subject: string; body: string }
  stale: boolean
}
export interface CareRule {
  id: string
  kind: CareKind
  purpose: Purpose
  serviceId: string | null
  channel: Channel
  offsetHours: number
  content: MessageContent
  enabled: boolean
}
export interface ImportSummary {
  id: string
  kind: 'customers' | 'appointments'
  filename: string
  status: 'previewed' | 'committed' | 'rolled_back'
  counts: Record<string, number>
  createdAt: string
}
export interface ImportDetail {
  import: ImportSummary
  rows: { row: number; outcome: 'new' | 'duplicate' | 'invalid'; errors: string[]; applied: string | null; label: string }[]
}
export interface Checkin {
  id: string
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  marketingChannels: Channel[]
  createdAt: string
  matches: { id: string; name: string }[]
  invitedBy: string | null
}
export interface SyncState {
  mode: SyncMode
  freshness: Freshness
  runs: { id: string; status: 'running' | 'succeeded' | 'failed'; counts: Record<string, number>; errorCode: string | null; startedAt: string }[]
}
export interface ModuleInfo {
  key: ModuleKey
  number: number
  name: string
  status: ModuleStatus
  core?: boolean
  enabled: boolean
  inPlan: boolean
}
export interface Reward {
  id: string
  name: string
  points: number
  active: boolean
}
export interface LoyaltyData {
  program: { active: boolean; pointsPerVisit: number; referralPoints: number; startedAt: string | null; expireMonths: number | null }
  rewards: Reward[]
  totals: { earned: number; redeemed: number; rewards: number; members: number; open: number }
  top: { id: string; name: string; points: number }[]
  referrals: { invited: number; referrers: number; visited: number }
}
export interface CustomerLoyaltyData {
  active: boolean
  balance: number
  /** Without a visit or a change before that day. */
  expiresAt: string | null
  entries: { id: string; kind: string; points: number; note: string; createdAt: string }[]
  rewards: Reward[]
  invited: number
  cardUrl: string | null
  referralUrl: string | null
}
export interface FeedbackList {
  days: number
  ratings: { rating: number; n: number }[]
  team: { id: string; name: string }[]
  feedback: { id: string; rating: number; comment: string; note: string; handledAt: string | null; createdAt: string; customerId: string; customerName: string; assignedTo: string | null; answer: { status: string; reason: string | null; body: string; channel: Channel; createdAt: string } | null }[]
}
export interface ReportGroup {
  name: string
  visits: number
  customers: number
  counted: number
  returned: number
}
export interface Reports {
  countedAt: string
  returnDays: number
  messageDays: number
  months: { month: string; visits: number; customers: number; newCustomers: number }[]
  firstVisits: { counted: number; returned: number }
  services: ReportGroup[]
  staff: ReportGroup[]
  messages: { kind: MessageKind; sent: number; visited: number }[]
}
export interface BusinessList {
  periodDays: number
  businesses: {
    id: string
    name: string
    role: Role
    status: string
    figures: null | { customers: number; visits: number; visitsPrevious: number; approvals: number; checkins: number; complaints: number; sendingPaused: 0 | 1 }
  }[]
}
