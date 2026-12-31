import { scrypt, timingSafeEqual } from 'node:crypto'

const encoder = new TextEncoder()

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const toHex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

export const newId = (): string => crypto.randomUUID()
export const randomToken = (bytes = 32): string => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)))
export const sha256 = async (value: string): Promise<string> =>
  toHex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))

/** `scope` separates uses of the one application secret from each other. */
export const hmac = async (secret: string, scope: string, value: string): Promise<string> => (await hmacAll(secret, scope, [value]))[0]!

/** Many at once with the key prepared one time, which is most of the work. */
export async function hmacAll(secret: string, scope: string, values: string[]): Promise<string[]> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return Promise.all(values.map(async (value) => toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${scope}\n${value}`)))))
}

export function safeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a)
  const y = encoder.encode(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

// OWASP-listed scrypt profile (N=2^14, r=8, p=5). Parameters are stored so they can be raised later.
const N = 16384
const R = 8
const P = 5

const derive = (password: string, salt: string, n: number, r: number, p: number): Promise<string> =>
  new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key.toString('hex')),
    ),
  )

export async function hashPassword(password: string): Promise<string> {
  const salt = randomToken(16)
  return `scrypt$${N}$${R}$${P}$${salt}$${await derive(password, salt, N, R, P)}`
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  // Unknown account: do the same work so timing does not reveal whether it exists.
  const [scheme, n, r, p, salt, hash] = (stored ?? `scrypt$${N}$${R}$${P}$none$${'0'.repeat(64)}`).split('$')
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const actual = await derive(password, salt, Number(n), Number(r), Number(p))
  return safeEqual(actual, hash) && stored !== null
}

/** Stateless link tokens: `<parts>~<signature>`. Parts are ids, so no personal data ends up in URLs. */
export async function signToken(secret: string, scope: string, parts: string[]): Promise<string> {
  const payload = parts.join('.')
  return `${payload}~${(await hmac(secret, scope, payload)).slice(0, 43)}`
}

export async function readToken(secret: string, scope: string, token: string): Promise<string[] | null> {
  const [payload, signature] = token.split('~')
  if (!payload || !signature) return null
  const expected = (await hmac(secret, scope, payload)).slice(0, 43)
  return safeEqual(signature, expected) ? payload.split('.') : null
}
