import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import CooldownRegimes from './CooldownRegimes.vue'
import { cooldownRegimes } from './regimes'

const REGIMES = cooldownRegimes({ Pawn: 3, Rook: 3, Knight: 3, Bishop: 3, Queen: 3, King: 3 })

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

function mountIt(regimes = REGIMES) {
  wrapper = mount(CooldownRegimes, { props: { regimes }, attachTo: document.body })
  return wrapper
}

const badge = (w: VueWrapper, i: number) => w.findAll('button.badge')[i]!
/** Explanations currently shown. */
const shown = (w: VueWrapper) =>
  w.findAll('[role=tooltip]').filter((t) => (t.element as HTMLElement).style.display !== 'none')

describe('CooldownRegimes', () => {
  it('shows one badge per region, each described by its explanation', () => {
    const w = mountIt()
    expect(w.findAll('button.badge').map((b) => b.text().replace(/\s+/g, ' '))).toEqual([
      'Pace Real-time', 'King Standoff', 'Pieces Flat',
    ])
    const describedBy = badge(w, 0).attributes('aria-describedby')!
    expect(w.find(`#${describedBy}`).text()).toContain('as fast as you can think')
    expect(shown(w)).toHaveLength(0)
  })

  it('opens on mouse hover and closes when the mouse leaves', async () => {
    const w = mountIt()
    await badge(w, 1).trigger('pointerenter', { pointerType: 'mouse' })
    expect(shown(w).map((t) => t.find('.info-title').text())).toEqual(['King Standoff'])
    expect(badge(w, 1).attributes('aria-expanded')).toBe('true')
    await badge(w, 1).trigger('pointerleave', { pointerType: 'mouse' })
    expect(shown(w)).toHaveLength(0)
  })

  it('ignores touch enter/leave; a tap pins it open and a second tap closes it', async () => {
    const w = mountIt()
    await badge(w, 0).trigger('pointerenter', { pointerType: 'touch' })
    expect(shown(w)).toHaveLength(0)
    await badge(w, 0).trigger('click')
    await badge(w, 0).trigger('pointerleave', { pointerType: 'touch' })
    expect(shown(w)).toHaveLength(1)
    await badge(w, 0).trigger('click')
    expect(shown(w)).toHaveLength(0)
  })

  it('a click keeps a hovered badge open after the mouse leaves', async () => {
    const w = mountIt()
    await badge(w, 2).trigger('pointerenter', { pointerType: 'mouse' })
    await badge(w, 2).trigger('click')
    await badge(w, 2).trigger('pointerleave', { pointerType: 'mouse' })
    expect(shown(w)).toHaveLength(1)
  })

  it('opens on keyboard focus, closes on blur and on Escape', async () => {
    const w = mountIt()
    await badge(w, 0).trigger('focus')
    expect(shown(w)).toHaveLength(1)
    await badge(w, 0).trigger('blur')
    expect(shown(w)).toHaveLength(0)
    await badge(w, 0).trigger('click')
    await badge(w, 0).trigger('keydown', { key: 'Escape' })
    expect(shown(w)).toHaveLength(0)
  })

  it('closes a pinned explanation on a press outside', async () => {
    const w = mountIt()
    await badge(w, 0).trigger('click')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await w.vm.$nextTick()
    expect(shown(w)).toHaveLength(0)
  })

  it('notes when a dimension matters little (Reflex pace)', async () => {
    const w = mountIt(cooldownRegimes({ Knight: 1, Bishop: 1, Queen: 1, King: 1 }))
    expect(badge(w, 1).classes()).toContain('muted')
    await badge(w, 1).trigger('click')
    expect(shown(w)[0]!.find('.note').exists()).toBe(true)
  })

  it('renders nothing without regions', () => {
    expect(mountIt([]).find('.regimes').exists()).toBe(false)
  })
})
