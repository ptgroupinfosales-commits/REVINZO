import { Hono } from 'hono'
import type { AppContext } from '../env'
import { requireReseller } from '../lib/auth'
import { resellerBusinesses } from '../services/resellers'

/** The area of a reseller. It only reads, and only what `resellerBusinesses` lists. */
export const reseller = new Hono<AppContext>()
reseller.use(requireReseller)

reseller.get('/', async (c) => {
  const r = c.get('reseller')
  const businesses = await resellerBusinesses(c.env, r)
  return c.json({
    name: r.name,
    url: `${c.env.PUBLIC_ORIGIN}/signup?reseller=${encodeURIComponent(r.code)}`,
    code: r.code,
    percent: r.percent,
    months: r.months,
    total: businesses.reduce((n, b) => n + b.commission, 0),
    businesses,
  })
})
