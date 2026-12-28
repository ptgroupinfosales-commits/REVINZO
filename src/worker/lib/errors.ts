/** `code` is a stable identifier the UI translates; never put personal data or internals in it. */
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 503,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(code)
  }
}
export const notFound = () => new ApiError(404, 'not_found')
