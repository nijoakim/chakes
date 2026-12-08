import { describe, expect, it } from 'vitest'
import { fromWire, fromWireKey, fromWireTuple, isLightSquare, sameSquare, squareKey, toWire } from './square'
import { displayToBoard, orientedSquares } from './orientation'

describe('square wire conversion', () => {
  it('round-trips through the wire {x, y} form', () => {
    expect(toWire([2, 5])).toEqual({ x: 5, y: 2 })
    expect(fromWire({ x: 5, y: 2 })).toEqual([2, 5])
  })

  it('parses backend legal-move keys and tuples as x,y', () => {
    expect(fromWireKey('4,1')).toEqual([1, 4])
    expect(fromWireTuple([4, 3])).toEqual([3, 4])
  })

  it('keys and compares squares', () => {
    expect(squareKey([3, 7])).toBe('3,7')
    expect(sameSquare([1, 2], [1, 2])).toBe(true)
    expect(sameSquare([1, 2], null)).toBe(false)
  })

  it('treats a1 as dark', () => {
    expect(isLightSquare([0, 0])).toBe(false)
    expect(isLightSquare([0, 1])).toBe(true)
  })
})

describe('orientation', () => {
  it('shows rank N at the top for white', () => {
    expect(displayToBoard(0, 0, 8, 8, 'white')).toEqual([7, 0])
  })

  it('shows rank 1 at the top with mirrored files for black', () => {
    expect(displayToBoard(0, 0, 8, 8, 'black')).toEqual([0, 7])
  })

  it('maps every display cell to a distinct square', () => {
    const keys = orientedSquares(3, 4, 'black').flat().map(squareKey)
    expect(new Set(keys).size).toBe(12)
  })
})
