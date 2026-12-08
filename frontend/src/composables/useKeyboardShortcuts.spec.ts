import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { useKeyboardShortcuts } from './useKeyboardShortcuts'

function press(key: string, target: EventTarget = window, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(e)
  return e
}

describe('useKeyboardShortcuts', () => {
  let wrapper: VueWrapper | null = null
  const escape = vi.fn()

  function mountWith(): VueWrapper {
    const Host = defineComponent({
      setup() {
        useKeyboardShortcuts({ Escape: escape })
        return () => h('div', [h('input'), h('button')])
      },
    })
    wrapper = mount(Host, { attachTo: document.body })
    return wrapper
  }

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    escape.mockReset()
  })

  it('runs the handler for its key', () => {
    mountWith()
    press('Escape')
    press('Enter')
    expect(escape).toHaveBeenCalledTimes(1)
  })

  it('removes the listener on unmount', () => {
    mountWith().unmount()
    wrapper = null
    press('Escape')
    expect(escape).not.toHaveBeenCalled()
  })

  it('leaves keys alone in text fields and keys a widget already handled', () => {
    const w = mountWith()
    press('Escape', w.find('input').element)
    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    handled.preventDefault()
    w.find('button').element.dispatchEvent(handled)
    expect(escape).not.toHaveBeenCalled()
    press('Escape', w.find('button').element)
    expect(escape).toHaveBeenCalledTimes(1)
  })

  it('ignores keys that only match Object.prototype members', () => {
    mountWith()
    expect(() => press('toString')).not.toThrow()
  })
})
