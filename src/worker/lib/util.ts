import type { Context } from 'hono'
import type { z } from 'zod'
import type { AppContext } from '../env'
import { ApiError } from './errors'

export const now = (): Date => new Date()

/** Parses and validates a JSON body. Zod issues are reduced to path + code, never echoing input. */
export async function readBody<S extends z.ZodType>(c: Context<AppContext>, schema: S): Promise<z.output<S>> {
  if (!c.req.header('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new ApiError(400, 'json_required')
  }
  let raw: unknown
  try {
    raw = await c.req.json()
  } catch {
    throw new ApiError(400, 'invalid_json')
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new ApiError(422, 'validation_failed', parsed.error.issues.slice(0, 20).map((i) => ({
      path: i.path.join('.'),
      code: i.code === 'custom' ? i.message : i.code,
    })))
  }
  return parsed.data
}

/** Escapes LIKE wildcards; use with ESCAPE '\'. */
export const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`

export const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
