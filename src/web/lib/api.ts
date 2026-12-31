export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: unknown,
  ) {
    super(code)
  }
  /** Validation problems by field path. */
  get fields(): Record<string, string> {
    if (this.code !== 'validation_failed' || !Array.isArray(this.details)) return {}
    return Object.fromEntries((this.details as { path: string; code: string }[]).map((d) => [d.path, d.code]))
  }
}

let csrfToken = ''
export const setCsrfToken = (token: string): void => {
  csrfToken = token
}
let onSignedOut: () => void = () => undefined
export const setSignedOutHandler = (fn: () => void): void => {
  onSignedOut = fn
}

let onTestAccess: () => void = () => undefined
export const setTestAccessHandler = (fn: () => void): void => {
  onTestAccess = fn
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(method === 'GET' ? {} : { 'X-CSRF-Token': csrfToken }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiFailure(0, 'offline', null)
  }
  const data = (await res.json().catch(() => null)) as { error?: { code: string; details?: unknown } } | null
  if (!res.ok) {
    // No answer of our own: Cloudflare stopped the request, for example because the plan's processor time was used up.
    const failure = new ApiFailure(res.status, data?.error?.code ?? (res.status === 503 || res.status === 429 ? 'server_busy' : 'internal_error'), data?.error?.details)
    if (failure.code === 'not_signed_in') onSignedOut()
    if (failure.code === 'test_access_required') onTestAccess()
    throw failure
  }
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T = unknown>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T = unknown>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: <T = unknown>(path: string) => request<T>('DELETE', path),
}
