import { describe, expect, it } from 'vitest'
import type { LabAction } from '../../src/shared/domain/lab-schema'
import { labIntent, labStart, labStep, type LabState } from '../../src/shared/domain/lab'

const play = (actions: LabAction[], from: LabState = labStart()) => actions.reduce((r, a) => labStep(r.state, a), { state: from, sent: 0 } as ReturnType<typeof labStep>)
const statuses = (s: LabState) => s.bookings.map((b) => b.status)

describe('simulated modules', () => {
  it('fill a cancelled time once, first come first served, and tell the others', () => {
    const asked = play([{ type: 'confirm.ask' }])
    expect([asked.sent, statuses(asked.state)]).toEqual([3, ['asked', 'asked', 'asked']])
    const offered = play([{ type: 'confirm.reply', booking: 'b1', yes: false }, { type: 'confirm.reply', booking: 'b2', yes: true }, { type: 'fill.offer', booking: 'b1' }], asked.state)
    // Three wait for a haircut, one of them never allowed offers.
    expect(offered.state.offers.map((o) => o.person)).toEqual(['p4', 'p5'])
    const filled = play([{ type: 'fill.accept', offer: 'o2' }], offered.state)
    expect(filled.state.bookings[0]).toMatchObject({ status: 'filled', person: 'p5' })
    expect(filled.state.offers.map((o) => o.status)).toEqual(['late', 'accepted'])
    expect(filled.state.waiting.map((w) => w.person)).toEqual(['p4', 'p6', 'p7'])
    expect(labStep(filled.state, { type: 'fill.accept', offer: 'o1' }).refused).toBe('nothing_to_do')
  })
  it('never send without permission, twice, or over the limit of a channel', () => {
    expect(labStep(labStart(), { type: 'recovery.remind', started: 's2' }).refused).toBe('no_offers_allowed')
    expect(play([{ type: 'recovery.remind', started: 's1' }, { type: 'recovery.remind', started: 's1' }]).refused).toBe('already_reminded')
    const closed = play([{ type: 'channel.limit', channel: 'sms', limit: 0 }])
    expect(labStep(closed.state, { type: 'recovery.remind', started: 's1' })).toMatchObject({ refused: 'channel_limit', sent: 0 })
    // The others are still asked; the one that could not be reached stays as it was.
    expect(statuses(labStep(closed.state, { type: 'confirm.ask' }).state)).toEqual(['booked', 'asked', 'asked'])
  })
  it('suggest replies by fixed rules and never change the state they were given', () => {
    const s = labStart()
    const copy = structuredClone(s)
    const r = play([{ type: 'confirm.ask' }, { type: 'confirm.reply', booking: 'b1', yes: false }], s)
    expect(s).toEqual(copy)
    expect(labIntent(r.state.threads.find((t) => t.person === 'p1')!.messages)).toBe('cancel')
    expect(labIntent([])).toBe('other')
  })
  it('keep cards and threads small', () => {
    const r = play([{ type: 'wallet.issue', person: 'p1' }, { type: 'wallet.points', person: 'p1', points: 10 }, { type: 'wallet.issue', person: 'p1' }])
    expect([r.refused, r.state.passes]).toEqual(['nothing_to_do', [{ person: 'p1', points: 10, version: 2 }]])
    let s = labStep(labStart(), { type: 'channel.limit', channel: 'whatsapp', limit: 50 }).state
    for (let i = 0; i < 50; i++) s = labStep(s, { type: 'inbox.reply', person: 'p5', text: `x${i}` }).state
    expect(s.threads[0]!.messages).toHaveLength(30)
    expect(labStep(s, { type: 'inbox.reply', person: 'p5', text: 'one more' }).refused).toBe('channel_limit')
  })
})
