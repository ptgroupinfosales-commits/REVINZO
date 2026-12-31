import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { app } from '../../src/worker/app'
import type { Env } from '../../src/worker/env'
import { addMember, createAdmin, createBusiness, createCustomer, expectCode, type Business } from './helpers'

const REAL = ['customers', 'appointments', 'messages', 'consents', 'consent_events', 'loyalty_entries', 'mock_deliveries', 'audit_logs', 'usage_months']
const counts = (b: Business) => Promise.all(REAL.map((t) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE tenant_id = ?`).bind(b.id).first('n')))

it('simulations stay inside their own table and their own business', async () => {
  const [a, b] = [await createBusiness(), await createBusiness()]
  await createCustomer(a, { visits: [10] })
  const staff = await addMember(a, 'staff')
  const before = await counts(a)
  expect(await a.owner.ok('POST', '/lab', { type: 'confirm.ask' })).toMatchObject({ sent: 3 })
  await a.owner.ok('POST', '/lab', { type: 'inbox.reply', person: 'p5', text: 'Hello' })
  expect(await counts(a)).toEqual(before)
  expect((await a.owner.ok('GET', '/lab')).state.bookings[0].status).toBe('asked')
  expect((await b.owner.ok('GET', '/lab')).state.bookings[0].status).toBe('booked')
  expectCode(await staff.get('/lab'), 403, 'forbidden')
  expect((await a.owner.post('/lab', { type: 'customers.delete' })).status).toBe(422)
  // Still not a module anyone can switch on.
  expect((await a.owner.ok('GET', '/business/modules')).modules.find((m: { key: string }) => m.key === 'fill')).toMatchObject({ status: 'simulated', enabled: false })
  expectCode(await (await createAdmin()).post(`/platform/tenants/${a.id}/modules`, { key: 'fill', enabled: true }), 409, 'module_not_built')
})

it('simulations do not exist in production', async () => {
  const b = await createBusiness()
  const call = async (path: string, e: Env) => {
    const ctx = createExecutionContext()
    // Production uses another cookie name; the session itself is the same.
    const res = await app.request(`https://app.example.com/api${path}`, { headers: { cookie: b.owner.cookie.replace('revinzo_session', '__Host-revinzo_session') } }, e, ctx)
    await waitOnExecutionContext(ctx)
    return res
  }
  const production = { ...env, APP_ENV: 'production' } as Env
  expect((await call('/business/modules', production)).status).toBe(200)
  expect((await call('/lab', production)).status).toBe(404)
  const { modules } = await (await call('/business/modules', production)).json<{ modules: { status: string }[] }>()
  expect(modules.some((m) => m.status === 'simulated')).toBe(false)
  expect(modules.filter((m) => m.status === 'planned')).toHaveLength(8)
})
