import { describe, expect, it } from 'vitest'
import { cooldownRegimes, type Regime } from './regimes'

const ORTHODOX = ['Pawn', 'Rook', 'Knight', 'Bishop', 'Queen', 'King']

function uniform(seconds: number, names = ORTHODOX): Record<string, number> {
  return Object.fromEntries(names.map((n) => [n, seconds]))
}

function ids(list: Regime[]): string[] {
  return list.map((r) => `${r.dimension}:${r.id}`)
}

describe('cooldownRegimes', () => {
  it('places the defaults (all 3s) at Real-time / Standoff / Flat', () => {
    expect(ids(cooldownRegimes(uniform(3)))).toEqual(['pace:realtime', 'king:standoff', 'pieces:flat'])
  })

  it('splits pace by the typical (median) cooldown', () => {
    expect(cooldownRegimes(uniform(1))[0]!.id).toBe('reflex')
    expect(cooldownRegimes(uniform(2))[0]!.id).toBe('realtime')
    expect(cooldownRegimes(uniform(9))[0]!.id).toBe('realtime')
    expect(cooldownRegimes(uniform(10))[0]!.id).toBe('strategic')
    // One slow piece does not move the typical cooldown.
    expect(cooldownRegimes({ ...uniform(1), Queen: 60 })[0]!.id).toBe('reflex')
  })

  it('compares the king with the fastest non-pawn attacker', () => {
    const king = (c: Record<string, number>) => cooldownRegimes(c).find((r) => r.dimension === 'king')!
    expect(king({ ...uniform(5), King: 3 }).id).toBe('nimble')
    expect(king({ ...uniform(5), King: 7 }).id).toBe('hunted')
    // A fast pawn is not the attacker that counts; a fast knight is.
    expect(king({ ...uniform(5), Pawn: 1 }).id).toBe('standoff')
    const r = king({ ...uniform(5), Knight: 2 })
    expect(r.id).toBe('hunted')
    expect(r.measure).toBe('King 5s; fastest attacker 2s (Knight).')
    expect(r.info).toMatch(/resting piece still gives check/)
  })

  it('compares strong pieces with minor pieces', () => {
    const pieces = (c: Record<string, number>) => cooldownRegimes(c).find((r) => r.dimension === 'pieces')!.id
    expect(pieces({ ...uniform(3), Queen: 5 })).toBe('heavy')
    expect(pieces({ ...uniform(3), Queen: 1 })).toBe('rampage')
    // Strong pieces are averaged (Knighted adds Archbishop and Chancellor).
    expect(pieces({ ...uniform(3), Queen: 5, Archbishop: 1, Chancellor: 3 })).toBe('flat')
  })

  it('flags pawns: no en passant at 0s, races when faster than minor pieces', () => {
    expect(ids(cooldownRegimes({ ...uniform(3), Pawn: 0 })).filter((k) => k.startsWith('pawns'))).toEqual([
      'pawns:no-en-passant', 'pawns:pawn-races',
    ])
    expect(ids(cooldownRegimes({ ...uniform(3), Pawn: 2 })).filter((k) => k.startsWith('pawns'))).toEqual([
      'pawns:pawn-races',
    ])
    // Berolina pawns race too, but en passant does not exist for them anyway.
    const berolina = { ...uniform(3, ['Berolina Pawn', 'Knight', 'Bishop', 'Queen', 'King']), 'Berolina Pawn': 0 }
    expect(ids(cooldownRegimes(berolina)).filter((k) => k.startsWith('pawns'))).toEqual(['pawns:pawn-races'])
  })

  it('mutes king, piece and pawn-race badges at Reflex pace', () => {
    const list = cooldownRegimes({ ...uniform(1), Pawn: 0 })
    expect(list.filter((r) => r.muted).map((r) => r.dimension)).toEqual(['king', 'pieces', 'pawns'])
    expect(list.find((r) => r.id === 'no-en-passant')!.muted).toBe(false)
  })

  it('leaves out dimensions that do not apply to the pieces present', () => {
    expect(ids(cooldownRegimes({ Rook: 3, Knight: 3 }))).toEqual(['pace:realtime'])
    expect(cooldownRegimes({})).toEqual([])
  })

  it('shows fractional seconds in the measure', () => {
    expect(cooldownRegimes({ Knight: 1, Bishop: 2 })[0]!.measure).toMatch(/^Typical cooldown 1\.5s\./)
  })
})
