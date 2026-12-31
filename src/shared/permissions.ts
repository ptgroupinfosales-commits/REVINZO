import type { Role } from './constants'

const STAFF = ['customers.read', 'customers.write', 'visits.write', 'consent.write', 'checkins.manage', 'qr.read', 'loyalty.redeem'] as const

const MANAGER = [
  ...STAFF,
  'growth.read',
  'customers.import',
  'customers.merge',
  'campaigns.read',
  'campaigns.write',
  'care.read',
  'care.write',
  'feedback.manage',
  'qr.write',
  'sync.read',
  'sync.run',
  'catalog.write',
  'settings.read',
  'sending.pause',
  'loyalty.read',
  'loyalty.adjust',
] as const

const OWNER = [
  ...MANAGER,
  'campaigns.approve',
  'care.approve',
  'customers.export',
  'customers.delete',
  'sending.resume',
  'settings.write',
  'team.manage',
  'audit.read',
  'business.delete',
] as const

export type Permission = (typeof OWNER)[number]

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  staff: STAFF,
  manager: MANAGER,
  owner: OWNER,
}

export const can = (role: Role, permission: Permission): boolean => ROLE_PERMISSIONS[role].includes(permission)
