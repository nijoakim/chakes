import { describe, expect, it } from 'vitest'
import { guidePieceFor, isFairy, sortPieceDefs } from './pieces'

const def = (name: string) => ({ name, default_cooldown: 3 })

describe('pieces', () => {
  it('tells fairy pieces from orthodox ones', () => {
    expect(isFairy('Knight')).toBe(false)
    expect(isFairy('Archbishop')).toBe(true)
  })

  it('sorts by name without mutating the input', () => {
    const defs = [def('Rook'), def('Bishop')]
    expect(sortPieceDefs(defs).map((p) => p.name)).toEqual(['Bishop', 'Rook'])
    expect(defs[0]!.name).toBe('Rook')
  })

  it('picks the guide piece: current if present, else fairy, Knight, first, none', () => {
    expect(guidePieceFor([def('Rook'), def('Knight')], 'Rook')).toBe('Rook')
    expect(guidePieceFor([def('Knight'), def('Archbishop')], 'Rook')).toBe('Archbishop')
    expect(guidePieceFor([def('Rook'), def('Knight')], null)).toBe('Knight')
    expect(guidePieceFor([def('Rook'), def('Pawn')], null)).toBe('Rook')
    expect(guidePieceFor([], 'Rook')).toBeNull()
  })
})
