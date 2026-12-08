import { describe, expect, it } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { ApiError } from '@/services/api'
import { useLatestRequest } from './useLatestRequest'

/** A promise with its resolve/reject exposed. */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const flush = () => new Promise((r) => setTimeout(r))

function setup() {
  const key = ref('a')
  const pending: Record<string, ReturnType<typeof deferred<string>>[]> = {}
  const fetcher = (k: string) => {
    const d = deferred<string>()
    ;(pending[k] ??= []).push(d)
    return d.promise
  }
  const scope = effectScope()
  const req = scope.run(() => useLatestRequest(key, fetcher))!
  return { key, pending, req, scope }
}

describe('useLatestRequest', () => {
  it('loads immediately and reports ready with the data', async () => {
    const { pending, req } = setup()
    expect(req.status.value).toBe('loading')
    pending.a![0]!.resolve('A')
    await flush()
    expect(req.status.value).toBe('ready')
    expect(req.data.value).toBe('A')
  })

  it('turns loading in the same tick the key changes', async () => {
    const { key, pending, req } = setup()
    pending.a![0]!.resolve('A')
    await flush()
    key.value = 'b'
    expect(req.status.value).toBe('loading')
    expect(req.data.value).toBe('A') // stale data stays visible
  })

  it('ignores responses that arrive after a newer request started', async () => {
    const { key, pending, req } = setup()
    key.value = 'b'
    await nextTick()
    pending.b![0]!.resolve('B')
    await flush()
    expect(req.data.value).toBe('B')
    pending.a![0]!.resolve('A') // late, out of order
    await flush()
    expect(req.data.value).toBe('B')
    expect(req.status.value).toBe('ready')
  })

  it('ignores a stale failure', async () => {
    const { key, pending, req } = setup()
    key.value = 'b'
    pending.a![0]!.reject(new Error('old'))
    await flush()
    expect(req.status.value).toBe('loading')
    expect(req.error.value).toBeNull()
  })

  it('reports errors and retries for the current key', async () => {
    const { pending, req } = setup()
    pending.a![0]!.reject(new ApiError('GET failed', 500, 'Boom'))
    await flush()
    expect(req.status.value).toBe('error')
    expect(req.error.value).toBe('Boom')

    req.retry()
    expect(req.status.value).toBe('loading')
    expect(req.error.value).toBeNull()
    pending.a![1]!.resolve('A')
    await flush()
    expect(req.status.value).toBe('ready')
    expect(req.data.value).toBe('A')
  })
})
