import { onScopeDispose, ref, type Ref } from 'vue'

/**
 * Whether a CSS media query currently matches, kept up to date. False where
 * matchMedia is unavailable (e.g. some test environments).
 */
export function useMediaQuery(query: string): Readonly<Ref<boolean>> {
  const mql = typeof window !== 'undefined' ? window.matchMedia?.(query) : undefined
  const matches = ref(mql?.matches ?? false)
  if (mql) {
    const onChange = (e: MediaQueryListEvent) => { matches.value = e.matches }
    mql.addEventListener('change', onChange)
    onScopeDispose(() => mql.removeEventListener('change', onChange))
  }
  return matches
}

/** The single-column layout of the setup and lobby screens. */
export const NARROW_QUERY = '(max-width: 860px)'
