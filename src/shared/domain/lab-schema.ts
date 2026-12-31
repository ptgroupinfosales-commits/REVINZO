import { z } from 'zod'
import { CHANNELS } from '../constants'
import { LAB_COLORS } from './lab'

// Apart from the rules, so that the page does not have to load the checks of the server.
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
