import { onScopeDispose, ref } from 'vue'

/** How long `copied` stays true after a successful copy. */
export const COPIED_FEEDBACK_MS = 1500

/**
 * Copy text to the clipboard with brief "Copied" feedback. Failures (no
 * clipboard API, insecure context, permission denied) are silent: `copied`
 * simply stays false. The feedback timer is cleared with the owning scope.
 */
export function useCopyToClipboard() {
  const copied = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  async function copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return false
    }
    copied.value = true
    clearTimeout(timer)
    timer = setTimeout(() => { copied.value = false }, COPIED_FEEDBACK_MS)
    return true
  }

  onScopeDispose(() => clearTimeout(timer))

  return { copied, copy }
}
