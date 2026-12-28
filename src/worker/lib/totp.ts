import { safeEqual, sha256 } from './crypto'

// RFC 6238 with the values every authenticator app supports: SHA-1, 6 digits, 30 seconds.
const STEP_MS = 30_000
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function newTotpSecret(): string {
  // 32 characters of 5 bits each: 160 bits. 256 is a multiple of 32, so the remainder is evenly spread.
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => ALPHABET[b % 32]).join('')
}

function decodeBase32(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.floor((s.length * 5) / 8))
  let bits = 0
  let value = 0
  let at = 0
  for (const ch of s) {
    value = ((value << 5) | ALPHABET.indexOf(ch)) & 0xffff
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out[at++] = (value >> bits) & 0xff
    }
  }
  return out
}

export async function totpCode(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', decodeBase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const counter = new DataView(new ArrayBuffer(8))
  counter.setBigUint64(0, BigInt(step))
  const mac = new DataView(await crypto.subtle.sign('HMAC', key, counter.buffer))
  const offset = mac.getUint8(19) & 0xf
  return String((mac.getUint32(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Returns the matching step, allowing one step of clock difference, or null. Steps up to `lastStep` are used up. */
export async function matchTotp(secret: string, code: string, lastStep: number, now: number): Promise<number | null> {
  const current = Math.floor(now / STEP_MS)
  for (const step of [current, current - 1, current + 1]) {
    if (step > lastStep && safeEqual(await totpCode(secret, step), code)) return step
  }
  return null
}

const aesKey = async (appSecret: string) =>
  crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`totp\n${appSecret}`)), 'AES-GCM', false, ['encrypt', 'decrypt'])
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((x) => Number.parseInt(x, 16)))

/** Bound to the user: a value copied to another account does not decrypt. */
export async function sealSecret(appSecret: string, userId: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(userId) }, await aesKey(appSecret), new TextEncoder().encode(secret))
  return `${hex(iv)}.${hex(new Uint8Array(sealed))}`
}
export async function openSecret(appSecret: string, userId: string, sealed: string): Promise<string> {
  const [iv = '', data = ''] = sealed.split('.')
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unhex(iv), additionalData: new TextEncoder().encode(userId) }, await aesKey(appSecret), unhex(data)),
  )
}

/** 80 random bits each, so a plain hash is enough. */
export const newRecoveryCodes = (): string[] => Array.from({ length: 8 }, () => hex(crypto.getRandomValues(new Uint8Array(10))).replace(/(.{5})(?=.)/g, '$1-'))
export const recoveryHash = (code: string): Promise<string> => sha256(`recovery\n${code.toLowerCase().replace(/[^0-9a-f]/g, '')}`)
