import { onActivated, onDeactivated, onMounted, onScopeDispose } from 'vue'

type Handler = (e: KeyboardEvent) => void

/** Text fields keep their own keys (Escape, Space, ...): shortcuts never fire there. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/**
 * Page-wide keyboard shortcuts, keyed by KeyboardEvent.key, for the lifetime of
 * the calling component. A shortcut is skipped when:
 *  - focus is in an editable field;
 *  - a focused widget already handled the key (`preventDefault`), e.g. the
 *    board's own Enter / Space / arrow keys;
 *  - an IME composition is in progress.
 *
 * The listener is attached on mount (and again when a kept-alive component is
 * re-activated) and removed on deactivation and when the component's scope is
 * disposed, so it never outlives the component — including one unmounted
 * before it finished mounting. Returns a function that removes it early.
 */
export function useKeyboardShortcuts(handlers: Record<string, Handler>): () => void {
  function onKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.isComposing || isEditable(e.target)) return
    // Own keys only: e.key must never reach Object.prototype members.
    if (!Object.hasOwn(handlers, e.key)) return
    handlers[e.key]?.(e)
  }

  let attached = false
  function start(): void {
    if (attached) return
    window.addEventListener('keydown', onKeydown)
    attached = true
  }
  function stop(): void {
    if (!attached) return
    window.removeEventListener('keydown', onKeydown)
    attached = false
  }

  onMounted(start)
  onActivated(start)
  onDeactivated(stop)
  onScopeDispose(stop)
  return stop
}
