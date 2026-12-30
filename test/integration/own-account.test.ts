import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { addMember, Client, createAdmin, createBusiness, emailOf, expectCode, linkFor, login, PASSWORD, unique, waitForMail, withTwoStep, adminProof } from './helpers'

const gone = async (email: string) => (await env.DB.prepare('SELECT 1 AS x FROM users WHERE email = ?').bind(email).first()) === null

describe('deleting your own account', () => {
  it('removes the person and leaves the business', async () => {
    const b = await createBusiness()
    const staff = await addMember(b, 'staff')
    const email = await emailOf(staff)
    expectCode(await staff.post('/auth/account/delete', { password: 'wrong-password-here' }), 403, 'invalid_credentials')
    await staff.ok('POST', '/auth/account/delete', { password: PASSWORD })
    expect(await gone(email)).toBe(true)
    expect((await staff.get('/auth/me')).status).toBe(401)
    expect((await login(email)).status).toBe(401)
    expect((await b.owner.ok('GET', '/business/team')).members).toHaveLength(1)
    expect((await b.owner.ok('GET', '/business/audit')).entries.map((e: { action: string }) => e.action)).toContain('team.left')
    await waitForMail(email, 'account_deleted')
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_logs WHERE metadata LIKE ?').bind(`%${email}%`).first('n')).toBe(0)
  })

  it('never leaves a business without an owner, also when two owners go at once', async () => {
    const b = await createBusiness()
    expectCode(await b.owner.post('/auth/account/delete', { password: PASSWORD }), 409, 'account_last_owner')
    const second = await addMember(b, 'owner')
    const both = await Promise.all([b.owner, second].map((c) => c.post('/auth/account/delete', { password: PASSWORD })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM memberships WHERE tenant_id = ? AND role = 'owner'`).bind(b.id).first('n')).toBe(1)
  })

  it('asks for a code with two-step sign-in, and refuses administrators', async () => {
    const b = await createBusiness()
    await addMember(b, 'owner')
    const { recoveryCodes, email } = await withTwoStep(b)
    expectCode(await b.owner.post('/auth/account/delete', { password: PASSWORD }), 403, 'code_required')
    await b.owner.ok('POST', '/auth/account/delete', { password: PASSWORD, code: recoveryCodes[0] })
    expect(await gone(email)).toBe(true)
    const admin = await createAdmin()
    expectCode(await admin.post('/auth/account/delete', await adminProof(admin)), 409, 'account_is_admin')
  })
})

describe('invitations by email', () => {
  it('carry the link in the language of the business', async () => {
    const b = await createBusiness('Bloom')
    const email = `new.${unique()}@example.com`
    const r = await b.owner.ok('POST', '/business/team/invitations', { email, role: 'staff' })
    expect(r.email).toBe('simulated')
    expect((await waitForMail(email, 'team_invite')).subject).toBe('Join Bloom on REVINZO')
    await new Client().ok('POST', '/auth/invitations/accept', { token: await linkFor(email, 'team_invite', 'invite'), name: 'Nora', password: PASSWORD })
    expect((await b.owner.ok('GET', '/business/team')).members).toHaveLength(2)
  })
})
