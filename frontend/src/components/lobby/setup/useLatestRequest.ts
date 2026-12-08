import { ref, shallowRef, toValue, watch, type MaybeRefOrGetter, type Ref, type ShallowRef } from 'vue'
import { errorMessage } from '@/services/catalogApi'

export type RequestStatus = 'loading' | 'ready' | 'error'

export interface LatestRequest<T> {
  /** Result of the latest successful request; may belong to an older key while loading or failed. */
  data: ShallowRef<T | null>
  /** 'ready' only when `data` is the result for the current key. */
  status: Ref<RequestStatus>
  /** Message of the latest request's failure, if it failed. */
  error: Ref<string | null>
  /** Repeat the request for the current key. */
  retry: () => void
}

/**
 * Fetch `fetcher(key)` whenever `key` changes. Only the latest request may
 * update the state: responses that arrive after a newer request started are
 * dropped, so quick changes cannot leave the result of an older key behind.
 *
 * The watcher runs synchronously, so `status` turns 'loading' in the same tick
 * the key changes and never reports a stale result as 'ready'.
 */
export function useLatestRequest<K, T>(
  key: MaybeRefOrGetter<K>,
  fetcher: (key: K) => Promise<T>,
): LatestRequest<T> {
  const data = shallowRef<T | null>(null)
  const status = ref<RequestStatus>('loading')
  const error = ref<string | null>(null)
  let seq = 0

  async function run(k: K) {
    const mine = ++seq
    status.value = 'loading'
    error.value = null
    try {
      const result = await fetcher(k)
      if (mine !== seq) return
      data.value = result
      status.value = 'ready'
    } catch (err) {
      if (mine !== seq) return
      error.value = errorMessage(err)
      status.value = 'error'
    }
  }

  watch(() => toValue(key), (k) => void run(k), { immediate: true, flush: 'sync' })

  return { data, status, error, retry: () => void run(toValue(key)) }
}
