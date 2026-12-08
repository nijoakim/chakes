import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import ChakesBoard from './ChakesBoard.vue'
import type { Color } from '@/services/types'
import type { DisplayBoard } from '@/chakes/types'
import type { Square } from '@/chakes/square'

// A 3-rank, 4-file board (non-square on purpose): row 0 is rank 1.
//   rank 3:  .  .  .  bK
//   rank 2:  .  .  .  .
//   rank 1:  wR wN .  .
function makeBoard(): DisplayBoard {
  return [
    [{ name: 'Rook', owner: 'white' }, { name: 'Knight', owner: 'white' }, null, null],
    [null, null, null, null],
    [null, null, null, { name: 'King', owner: 'black' }],
  ]
}

let wrapper: VueWrapper | null = null

function mountBoard(props: { viewer?: Color; selected?: Square | null; legalMoves?: Set<string> | null } = {}) {
  wrapper = mount(ChakesBoard, {
    attachTo: document.body,
    props: {
      board: makeBoard(),
      cooldowns: [[0, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
      maxCooldowns: { Knight: 3 },
      viewer: props.viewer ?? 'white',
      selected: props.selected ?? null,
      legalMoves: props.legalMoves ?? new Set<string>(),
      rejectedSquares: new Set<string>(),
      recentMoves: [],
      inCheck: { white: false, black: true },
      inAntiCheck: { white: false, black: false },
      gameId: 'g1',
    },
  })
  return wrapper
}

const cell = (w: VueWrapper, key: string) => w.get<HTMLElement>(`[data-sq="${key}"]`)
const tabStops = (w: VueWrapper) => w.findAll('[role="gridcell"][tabindex="0"]').map((c) => c.attributes('data-sq'))

function key(w: VueWrapper, target: string, k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  cell(w, target).element.dispatchEvent(e)
  return e
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.useRealTimers()
})

describe('ChakesBoard grid semantics', () => {
  it('is a grid of rows of gridcells with a single tab stop', () => {
    const w = mountBoard()
    const grid = w.get('[role="grid"]')
    expect(grid.attributes('aria-label')).toBe('Game board')
    const help = document.getElementById(grid.attributes('aria-describedby')!)
    expect(help?.textContent).toContain('Shift+Enter')
    expect(w.findAll('[role="row"]')).toHaveLength(3)
    expect(w.findAll('[role="row"] > [role="gridcell"]')).toHaveLength(12)
    // White's tab stop starts bottom left: a1.
    expect(tabStops(w)).toEqual(['0,0'])
  })

  it('starts black on its own back rank, bottom left on screen', () => {
    expect(tabStops(mountBoard({ viewer: 'black' }))).toEqual(['2,3'])
  })

  it('names squares by coordinate, piece and state', () => {
    const w = mountBoard({ selected: [0, 0], legalMoves: new Set(['1,0', '2,3']) })
    expect(cell(w, '0,0').attributes('aria-label')).toBe('a1, White Rook')
    expect(cell(w, '0,0').attributes('aria-selected')).toBe('true')
    expect(cell(w, '0,1').attributes('aria-selected')).toBe('false')
    expect(cell(w, '0,1').attributes('aria-label')).toBe('b1, White Knight, on cooldown')
    expect(cell(w, '1,0').attributes('aria-label')).toBe('a2, empty, legal move')
    expect(cell(w, '2,3').attributes('aria-label')).toBe('d3, Black King, in check, legal capture')
    // The selected piece holds the tab stop until the board is focused.
    expect(tabStops(w)).toEqual(['0,0'])
  })

  it('hides decorative content from assistive technology', () => {
    const w = mountBoard()
    expect(w.get('.rank-labels').attributes('aria-hidden')).toBe('true')
    expect(w.get('.file-labels').attributes('aria-hidden')).toBe('true')
    expect(cell(w, '0,0').find('[aria-hidden="true"].square-piece').exists()).toBe(true)
  })
})

describe('ChakesBoard keyboard', () => {
  it('moves focus and the tab stop with the arrow keys in display order (white)', () => {
    const w = mountBoard()
    cell(w, '0,0').element.focus()
    const e = key(w, '0,0', 'ArrowUp')
    expect(e.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(cell(w, '1,0').element)
    key(w, '1,0', 'ArrowRight')
    expect(document.activeElement).toBe(cell(w, '1,1').element)
    return w.vm.$nextTick().then(() => expect(tabStops(w)).toEqual(['1,1']))
  })

  it('follows the flipped orientation for black', () => {
    const w = mountBoard({ viewer: 'black' })
    cell(w, '2,3').element.focus()
    key(w, '2,3', 'ArrowUp') // towards rank 1 on black's screen
    expect(document.activeElement).toBe(cell(w, '1,3').element)
    key(w, '1,3', 'ArrowRight') // towards the a-file on black's screen
    expect(document.activeElement).toBe(cell(w, '1,2').element)
    key(w, '1,2', 'Home', { ctrlKey: true }) // top left on screen: d1
    expect(document.activeElement).toBe(cell(w, '0,3').element)
  })

  it('stops at the edge', () => {
    const w = mountBoard()
    cell(w, '0,0').element.focus()
    key(w, '0,0', 'ArrowLeft')
    key(w, '0,0', 'ArrowDown')
    expect(document.activeElement).toBe(cell(w, '0,0').element)
  })

  it('Enter and Space click the focused square; Shift+Enter right-clicks it', () => {
    const w = mountBoard()
    expect(key(w, '0,1', 'Enter').defaultPrevented).toBe(true)
    expect(key(w, '1,1', ' ').defaultPrevented).toBe(true)
    key(w, '2,2', 'Enter', { shiftKey: true })
    key(w, '2,1', ' ', { shiftKey: true })
    expect(w.emitted('squareClick')).toEqual([[[0, 1]], [[1, 1]]])
    const right = w.emitted('squareRightClick')!
    expect(right.map(([sq]) => sq)).toEqual([[2, 2], [2, 1]])
    expect(right[0]![1]).toBeInstanceOf(KeyboardEvent)
  })

  it('ignores auto-repeat and modified Enter', () => {
    const w = mountBoard()
    key(w, '0,1', 'Enter', { repeat: true })
    key(w, '0,1', 'Enter', { ctrlKey: true })
    key(w, '0,1', 'Enter', { altKey: true })
    expect(w.emitted('squareClick')).toBeUndefined()
  })

  it('leaves Escape and other keys to the page shortcuts', () => {
    const w = mountBoard({ selected: [0, 0] })
    expect(key(w, '0,0', 'Escape').defaultPrevented).toBe(false)
    expect(key(w, '0,0', 'x').defaultPrevented).toBe(false)
    expect(w.emitted('squareClick')).toBeUndefined()
    expect(w.emitted('squareRightClick')).toBeUndefined()
  })

  it('keeps mouse clicks and right clicks working', async () => {
    const w = mountBoard()
    await cell(w, '0,1').trigger('click')
    await cell(w, '2,0').trigger('contextmenu')
    expect(w.emitted('squareClick')).toEqual([[[0, 1]]])
    expect(w.emitted('squareRightClick')![0]![0]).toEqual([2, 0])
  })

  it('moves the tab stop to a square focused by the mouse', async () => {
    const w = mountBoard()
    cell(w, '2,2').element.focus()
    await w.vm.$nextTick()
    expect(tabStops(w)).toEqual(['2,2'])
  })
})

describe('ChakesBoard announcements', () => {
  const live = (w: VueWrapper) => w.get('[aria-live="polite"]').text()

  it('announces moves recovered from the board', async () => {
    vi.useFakeTimers()
    const w = mountBoard()
    const board = makeBoard()
    board[2]![2] = board[0]![1]!
    board[0]![1] = null
    await w.setProps({ board, recentMoves: [{ id: 7, from: [0, 1], to: [2, 2], own: true }] })
    vi.advanceTimersByTime(100)
    await w.vm.$nextTick()
    expect(live(w)).toBe('White Knight b1 to c3')
    // The same move list again (e.g. another highlight expiring) is not re-announced.
    await w.setProps({ recentMoves: [{ id: 7, from: [0, 1], to: [2, 2], own: true }] })
    vi.advanceTimersByTime(100)
    await w.vm.$nextTick()
    expect(live(w)).toBe('White Knight b1 to c3')
  })

  it('announces a selection and its legal moves once they arrive', async () => {
    vi.useFakeTimers()
    const w = mountBoard()
    await w.setProps({ selected: [0, 0], legalMoves: null })
    vi.advanceTimersByTime(100)
    await w.vm.$nextTick()
    expect(live(w)).toBe('Selected White Rook a1')
    await w.setProps({ legalMoves: new Set(['1,0']) })
    vi.advanceTimersByTime(100)
    await w.vm.$nextTick()
    expect(live(w)).toBe('1 legal move')
  })

  it('announces a rejected move', async () => {
    vi.useFakeTimers()
    const w = mountBoard()
    await w.setProps({ rejectedSquares: new Set(['0,1']) })
    vi.advanceTimersByTime(100)
    await w.vm.$nextTick()
    expect(live(w)).toBe('Move rejected')
  })
})
