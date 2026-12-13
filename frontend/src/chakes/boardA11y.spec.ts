import { describe, expect, it } from 'vitest'
import {
  fileLabel, legalMovesAnnouncement, moveAnnouncement, selectionAnnouncement, squareLabel, squareName,
} from './boardA11y'

const knight = { name: 'Knight', owner: 'white' } as const
const pawn = { name: 'Pawn', owner: 'black' } as const

describe('square names', () => {
  it('uses a–z, then A–Z, then Greek files and 1-based ranks', () => {
    expect(squareName([0, 0])).toBe('a1')
    expect(squareName([3, 4])).toBe('e4')
    expect(squareName([9, 25])).toBe('z10')
    expect(squareName([0, 26])).toBe('A1')
    expect(squareName([0, 51])).toBe('Z1')
    expect(squareName([0, 52])).toBe('α1')
    expect(squareName([0, 75])).toBe('ω1')
    expect(fileLabel(63)).toBe('μ')
  })

  it('spells out files beyond the alphabet', () => {
    expect(fileLabel(76)).toBe('?')
    expect(squareName([1, 76])).toBe('file 77 rank 2')
  })
})

describe('squareLabel', () => {
  const base = { square: [3, 4] as const, piece: null, legal: false, onCooldown: false, alert: null }

  it('names an empty square', () => {
    expect(squareLabel(base)).toBe('e4, empty')
  })

  it('names the piece and its states', () => {
    expect(squareLabel({ ...base, piece: knight, onCooldown: true })).toBe('e4, White Knight, on cooldown')
    expect(squareLabel({ ...base, piece: { name: 'King', owner: 'black' }, alert: 'check' }))
      .toBe('e4, Black King, in check')
    expect(squareLabel({ ...base, piece: { name: 'Anti-King', owner: 'white' }, alert: 'anti-check' }))
      .toBe('e4, White Anti-King, in anti-check')
  })

  it('marks legal targets as moves or captures', () => {
    expect(squareLabel({ ...base, legal: true })).toBe('e4, empty, legal move')
    expect(squareLabel({ ...base, piece: pawn, legal: true })).toBe('e4, Black Pawn, legal capture')
  })
})

describe('announcements', () => {
  it('describes moves', () => {
    expect(moveAnnouncement([0, 6], [2, 5], knight)).toBe('White Knight g1 to f3')
    expect(moveAnnouncement([0, 6], [2, 5], null)).toBe('Move g1 to f3')
  })

  it('describes selections with the legal-move count once known', () => {
    expect(selectionAnnouncement([0, 6], knight, null)).toBe('Selected White Knight g1')
    expect(selectionAnnouncement([0, 6], knight, new Set(['2,5', '2,7']))).toBe('Selected White Knight g1, 2 legal moves')
    expect(legalMovesAnnouncement(new Set(['2,5']))).toBe('1 legal move')
    expect(legalMovesAnnouncement(new Set())).toBe('0 legal moves')
  })
})
