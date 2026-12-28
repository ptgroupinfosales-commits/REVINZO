import { useCallback, useEffect, useState } from 'react'
import { api, ApiFailure } from './api'

const toFailure = (e: unknown) => (e instanceof ApiFailure ? e : new ApiFailure(0, 'internal_error', null))

/** Loads a GET endpoint. Keeps showing the previous data while reloading. */
export function useApi<T>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: ApiFailure }>({ path: null })
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!path) return
    let current = true
    api.get<T>(path).then(
      (data) => current && setState({ path, data }),
      (e: unknown) => current && setState({ path, error: toFailure(e) }),
    )
    return () => {
      current = false
    }
  }, [path, version])
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { data: state.data, error: state.error, reload, loading: state.path !== path }
}

/** Runs one write at a time and keeps its error. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiFailure | null>(null)
  const run = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(toFailure(e))
      return false
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, error, run, clear: useCallback(() => setError(null), []) }
}

export function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setOut(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return out
}
