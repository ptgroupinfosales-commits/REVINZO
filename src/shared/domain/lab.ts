import { z } from 'zod'
import { CHANNELS, type Channel } from '../constants'

/**
 * Simulations of modules that are not built. Everything happens inside one invented state: the functions here take it and
 * return a new one. They cannot reach customers, visits or messages, because they are never given any.
 */
export const LAB_SERVICES = ['cut', 'colour', 'nails'] as const
export type LabService = (typeof LAB_SERVICES)[number]
export const LAB_COLORS = ['#0f5e4b', '#1f4e8c', '#8a2f55', '#7a4a00'] as const
export const LAB_INTENTS = ['cancel', 'confirm', 'time', 'price', 'other'] as const
export type LabIntent = (typeof LAB_INTENTS)[number]

interface Person {
  id: string
  name: string
  channel: Channel
  /** Whether this person allowed offers. Without it only messages about their own booking are possible. */
  offers: boolean
}
/** Texts of the simulation are stored as keys, so every person reads them in their own language. */
export interface LabMessage {
  from: 'business' | 'customer'
  key?: 'askConfirm' | 'yes' | 'no' | 'offer' | 'offerYes' | 'offerLate' | 'reminder' | 'askPrice' | 'askTime'
  text?: string
  hour?: number
  service?: LabService
}
export interface LabState {
  people: Person[]
  /** Tomorrow's bookings. */
  bookings: { id: string; person: string | null; service: LabService; hour: number; status: 'booked' | 'asked' | 'confirmed' | 'free' | 'filled' }[]
  waiting: { person: string; service: LabService }[]
  offers: { id: string; booking: string; person: string; status: 'sent' | 'accepted' | 'late' }[]
  /** Somebody who began to book and stopped. */
  started: { id: string; person: string; service: LabService; status: 'open' | 'reminded' | 'booked' }[]
  threads: { person: string; unread: boolean; messages: LabMessage[] }[]
  passes: { person: string; points: number; version: number }[]
  channels: Record<Channel, { limit: number; used: number }>
  brand: { name: string; color: (typeof LAB_COLORS)[number] }
}

export const labActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reset') }),
  z.object({ type: z.literal('confirm.ask') }),
  z.object({ type: z.literal('confirm.reply'), booking: z.string().max(10), yes: z.boolean() }),
  z.object({ type: z.literal('fill.offer'), booking: z.string().max(10) }),
  z.object({ type: z.literal('fill.accept'), offer: z.string().max(10) }),
  z.object({ type: z.literal('recovery.remind'), started: z.string().max(10) }),
  z.object({ type: z.literal('recovery.finish'), started: z.string().max(10) }),
  z.object({ type: z.literal('inbox.reply'), person: z.string().max(10), text: z.string().trim().min(1).max(300) }),
  z.object({ type: z.literal('inbox.read'), person: z.string().max(10) }),
  z.object({ type: z.literal('wallet.issue'), person: z.string().max(10) }),
  z.object({ type: z.literal('wallet.points'), person: z.string().max(10), points: z.number().int().min(1).max(100) }),
  z.object({ type: z.literal('channel.limit'), channel: z.enum(CHANNELS), limit: z.number().int().min(0).max(50) }),
  z.object({ type: z.literal('brand.set'), name: z.string().trim().min(1).max(40), color: z.enum(LAB_COLORS) }),
])
export type LabAction = z.output<typeof labActionSchema>

/** Why nothing happened. Shown to the user, because the refusals are the interesting part of these modules. */
export type LabRefusal = 'nothing_to_do' | 'channel_limit' | 'no_offers_allowed' | 'nobody_waiting' | 'already_reminded'
export interface LabResult {
  state: LabState
  refused?: LabRefusal
  /** Simulated messages of this step. */
  sent: number
}

export const labStart = (): LabState => ({
  people: [
    { id: 'p1', name: 'Anna Example', channel: 'sms', offers: true },
    { id: 'p2', name: 'Bram Sample', channel: 'whatsapp', offers: false },
    { id: 'p3', name: 'Chi Demo', channel: 'email', offers: true },
    { id: 'p4', name: 'Dana Fictief', channel: 'sms', offers: true },
    { id: 'p5', name: 'Emil Vzor', channel: 'whatsapp', offers: true },
    { id: 'p6', name: 'Fien Mau', channel: 'email', offers: false },
    { id: 'p7', name: 'Hana Test', channel: 'sms', offers: true },
  ],
  bookings: [
    { id: 'b1', person: 'p1', service: 'cut', hour: 9, status: 'booked' },
    { id: 'b2', person: 'p2', service: 'colour', hour: 11, status: 'booked' },
    { id: 'b3', person: 'p3', service: 'nails', hour: 14, status: 'booked' },
  ],
  waiting: [
    { person: 'p4', service: 'cut' },
    { person: 'p5', service: 'cut' },
    { person: 'p6', service: 'cut' },
    { person: 'p7', service: 'nails' },
  ],
  offers: [],
  started: [
    { id: 's1', person: 'p7', service: 'colour', status: 'open' },
    { id: 's2', person: 'p6', service: 'nails', status: 'open' },
  ],
  threads: [
    { person: 'p5', unread: true, messages: [{ from: 'customer', key: 'askPrice' }] },
    { person: 'p3', unread: true, messages: [{ from: 'customer', key: 'askTime' }] },
  ],
  passes: [],
  channels: { email: { limit: 10, used: 0 }, sms: { limit: 5, used: 0 }, whatsapp: { limit: 5, used: 0 } },
  brand: { name: 'Salon Example', color: LAB_COLORS[0] },
})

const KEEP = 30

export function labStep(before: LabState, a: LabAction): LabResult {
  if (a.type === 'reset') return { state: labStart(), sent: 0 }
  const s = structuredClone(before)
  let sent = 0
  const same = (refused: LabRefusal): LabResult => ({ state: before, refused, sent: 0 })
  const person = (id: string | null) => s.people.find((p) => p.id === id)
  const write = (id: string, m: LabMessage) => {
    let t = s.threads.find((x) => x.person === id)
    if (!t) s.threads.push((t = { person: id, unread: false, messages: [] }))
    t.messages = [...t.messages, m].slice(-KEEP)
    t.unread = m.from === 'customer'
  }
  /** Every message goes through here, so the limit of a channel holds for all modules together. */
  const send = (id: string, m: Omit<LabMessage, 'from'>): boolean => {
    const channel = s.channels[person(id)!.channel]
    if (channel.used >= channel.limit) return false
    channel.used++
    sent++
    write(id, { from: 'business', ...m })
    return true
  }
  const done = (): LabResult => ({ state: s, sent })

  switch (a.type) {
    case 'confirm.ask': {
      const open = s.bookings.filter((b) => b.status === 'booked')
      if (open.length === 0) return same('nothing_to_do')
      for (const b of open) if (send(b.person!, { key: 'askConfirm', hour: b.hour, service: b.service })) b.status = 'asked'
      return sent ? done() : same('channel_limit')
    }
    case 'confirm.reply': {
      const b = s.bookings.find((x) => x.id === a.booking && x.status === 'asked')
      if (!b) return same('nothing_to_do')
      write(b.person!, { from: 'customer', key: a.yes ? 'yes' : 'no' })
      b.status = a.yes ? 'confirmed' : 'free'
      if (!a.yes) b.person = null
      return done()
    }
    case 'fill.offer': {
      const b = s.bookings.find((x) => x.id === a.booking && x.status === 'free')
      if (!b) return same('nothing_to_do')
      const waiting = s.waiting.filter((w) => w.service === b.service && !s.offers.some((o) => o.booking === b.id && o.person === w.person))
      if (waiting.length === 0) return same('nobody_waiting')
      const allowed = waiting.filter((w) => person(w.person)!.offers)
      if (allowed.length === 0) return same('no_offers_allowed')
      for (const w of allowed) if (send(w.person, { key: 'offer', hour: b.hour, service: b.service })) s.offers.push({ id: `o${s.offers.length + 1}`, booking: b.id, person: w.person, status: 'sent' })
      return sent ? done() : same('channel_limit')
    }
    case 'fill.accept': {
      const o = s.offers.find((x) => x.id === a.offer && x.status === 'sent')
      const b = s.bookings.find((x) => x.id === o?.booking && x.status === 'free')
      if (!o || !b) return same('nothing_to_do')
      // First come, first served. The others are told, so nobody travels for nothing.
      o.status = 'accepted'
      b.status = 'filled'
      b.person = o.person
      s.waiting = s.waiting.filter((w) => !(w.person === o.person && w.service === b.service))
      write(o.person, { from: 'customer', key: 'offerYes' })
      for (const other of s.offers) {
        if (other.booking !== b.id || other.status !== 'sent') continue
        other.status = 'late'
        send(other.person, { key: 'offerLate', hour: b.hour })
      }
      return done()
    }
    case 'recovery.remind': {
      const x = s.started.find((y) => y.id === a.started)
      if (!x || x.status === 'booked') return same('nothing_to_do')
      if (x.status === 'reminded') return same('already_reminded')
      if (!person(x.person)!.offers) return same('no_offers_allowed')
      if (!send(x.person, { key: 'reminder', service: x.service })) return same('channel_limit')
      x.status = 'reminded'
      return done()
    }
    case 'recovery.finish': {
      const x = s.started.find((y) => y.id === a.started && y.status !== 'booked')
      if (!x) return same('nothing_to_do')
      x.status = 'booked'
      return done()
    }
    case 'inbox.reply':
      if (!s.threads.some((t) => t.person === a.person)) return same('nothing_to_do')
      return send(a.person, { text: a.text }) ? done() : same('channel_limit')
    case 'inbox.read': {
      const t = s.threads.find((x) => x.person === a.person)
      if (!t?.unread) return same('nothing_to_do')
      t.unread = false
      return done()
    }
    case 'wallet.issue':
      if (!person(a.person) || s.passes.some((p) => p.person === a.person)) return same('nothing_to_do')
      s.passes.push({ person: a.person, points: 0, version: 1 })
      return done()
    case 'wallet.points': {
      const p = s.passes.find((x) => x.person === a.person)
      if (!p) return same('nothing_to_do')
      p.points += a.points
      p.version++
      return done()
    }
    case 'channel.limit':
      s.channels[a.channel].limit = a.limit
      return done()
    case 'brand.set':
      s.brand = { name: a.name, color: a.color }
      return done()
  }
}

/** What the last message of the customer is about. Fixed rules, not a language model. */
export function labIntent(messages: LabMessage[]): LabIntent {
  const last = messages.findLast((m) => m.from === 'customer')
  switch (last?.key) {
    case 'no': return 'cancel'
    case 'yes': case 'offerYes': return 'confirm'
    case 'askTime': return 'time'
    case 'askPrice': return 'price'
    default: return 'other'
  }
}
