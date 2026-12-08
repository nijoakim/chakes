import { describe, expect, it } from 'vitest'
import { boardToDisplay, navigate, navigateSquare } from './boardNav'
import { displayToBoard } from './orientation'

describe('navigate (display coordinates)', () => {
  const nav = (pos: [number, number], key: string, ctrlKey = false) => navigate(pos, { key, ctrlKey }, 5, 7)

  it('moves one cell per arrow key', () => {
    expect(nav([2, 3], 'ArrowUp')).toEqual([1, 3])
    expect(nav([2, 3], 'ArrowDown')).toEqual([3, 3])
    expect(nav([2, 3], 'ArrowLeft')).toEqual([2, 2])
    expect(nav([2, 3], 'ArrowRight')).toEqual([2, 4])
  })

  it('stops at the edges without wrapping', () => {
    expect(nav([0, 0], 'ArrowUp')).toEqual([0, 0])
    expect(nav([0, 0], 'ArrowLeft')).toEqual([0, 0])
    expect(nav([4, 6], 'ArrowDown')).toEqual([4, 6])
    expect(nav([4, 6], 'ArrowRight')).toEqual([4, 6])
  })

  it('jumps with Home / End, Ctrl+Home / Ctrl+End and PageUp / PageDown', () => {
    expect(nav([2, 3], 'Home')).toEqual([2, 0])
    expect(nav([2, 3], 'End')).toEqual([2, 6])
    expect(nav([2, 3], 'Home', true)).toEqual([0, 0])
    expect(nav([2, 3], 'End', true)).toEqual([4, 6])
    expect(navigate([2, 3], { key: 'End', metaKey: true }, 5, 7)).toEqual([4, 6])
    expect(nav([2, 3], 'PageUp')).toEqual([0, 3])
    expect(nav([2, 3], 'PageDown')).toEqual([4, 3])
  })

  it('ignores other keys and empty boards', () => {
    expect(nav([2, 3], 'Enter')).toBeNull()
    expect(nav([2, 3], 'a')).toBeNull()
    expect(navigate([0, 0], { key: 'ArrowUp' }, 0, 0)).toBeNull()
  })
})

describe('navigateSquare (board space, respecting orientation)', () => {
  it('inverts displayToBoard for both viewers on non-square boards', () => {
    for (const viewer of ['white', 'black'] as const) {
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 10; c++) {
          const [dr, dc] = boardToDisplay([r, c], 3, 10, viewer)
          expect(displayToBoard(dr, dc, 3, 10, viewer)).toEqual([r, c])
        }
      }
    }
  })

  it('for white, ArrowUp goes up the ranks and ArrowRight along the files', () => {
    // e4 = [3, 4]
    expect(navigateSquare([3, 4], { key: 'ArrowUp' }, 8, 8, 'white')).toEqual([4, 4])
    expect(navigateSquare([3, 4], { key: 'ArrowRight' }, 8, 8, 'white')).toEqual([3, 5])
  })

  it('for black (flipped), ArrowUp goes towards rank 1 and ArrowRight towards the a-file', () => {
    expect(navigateSquare([3, 4], { key: 'ArrowUp' }, 8, 8, 'black')).toEqual([2, 4])
    expect(navigateSquare([3, 4], { key: 'ArrowRight' }, 8, 8, 'black')).toEqual([3, 3])
    // Ctrl+Home is the top-left cell on screen: h1 for black.
    expect(navigateSquare([3, 4], { key: 'Home', ctrlKey: true }, 8, 8, 'black')).toEqual([0, 7])
  })

  it('works on wide boards', () => {
    expect(navigateSquare([0, 0], { key: 'End' }, 4, 60, 'white')).toEqual([0, 59])
    expect(navigateSquare([0, 59], { key: 'ArrowRight' }, 4, 60, 'white')).toEqual([0, 59])
  })
})
