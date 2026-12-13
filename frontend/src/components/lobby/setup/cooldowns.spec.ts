import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BASE_COOLDOWN, MAX_COOLDOWN, adjustBase, clampCooldown, concreteCooldown, defaultState,
  formatOffset, formatOffsetSeconds, isDefaultState, isOverride, parseCooldownInput, parseOffsetInput,
  resolveCooldowns, retainOffsets, stateFromCooldowns, withPieceCooldown, withPieceOffset, withPieceReset,
} from './cooldowns'

const DEFS = [
  { name: 'Knight', default_cooldown: 2 },
  { name: 'Queen', default_cooldown: 6 },
  { name: 'Rook', default_cooldown: 4 },
]

describe('clampCooldown', () => {
  it('rounds and clamps into [0, MAX_COOLDOWN]', () => {
    expect(clampCooldown(2.4)).toBe(2)
    expect(clampCooldown(2.5)).toBe(3)
    expect(clampCooldown(-1)).toBe(0)
    expect(clampCooldown(MAX_COOLDOWN + 10)).toBe(MAX_COOLDOWN)
  })
})

describe('offset math', () => {
  it('pieces without an offset follow the base', () => {
    const state = { base: 5, offsets: {} }
    expect(concreteCooldown(state, 'Rook')).toBe(5)
    expect(isOverride(state.offsets, 'Rook')).toBe(false)
  })

  it('stores a piece cooldown as an offset that follows later base changes', () => {
    const state = { base: 5, offsets: {} }
    const offsets = withPieceCooldown(state, 'Rook', 8)
    expect(offsets).toEqual({ Rook: 3 })
    expect(isOverride(offsets, 'Rook')).toBe(true)
    expect(concreteCooldown({ base: 5, offsets }, 'Rook')).toBe(8)
    expect(concreteCooldown({ base: 7, offsets }, 'Rook')).toBe(10)
    expect(formatOffset({ base: 5, offsets }, 'Rook')).toBe('+3')
  })

  it('setting a piece to the base value clears its override', () => {
    const offsets = withPieceCooldown({ base: 5, offsets: { Rook: 3 } }, 'Rook', 5)
    expect(isOverride(offsets, 'Rook')).toBe(false)
  })

  it('clamps the concrete value but keeps the offset', () => {
    const state = { base: 1, offsets: { Knight: -3 } }
    expect(concreteCooldown(state, 'Knight')).toBe(0)
    expect(formatOffset(state, 'Knight')).toBe('−1')
    expect(formatOffset({ base: 0, offsets: { Knight: -3 } }, 'Knight')).toBe('±0')
    expect(concreteCooldown({ base: MAX_COOLDOWN, offsets: { Queen: 5 } }, 'Queen')).toBe(MAX_COOLDOWN)
  })

  it('formats negative offsets with a minus sign', () => {
    expect(formatOffset({ base: 5, offsets: { Knight: -2 } }, 'Knight')).toBe('−2')
  })

  it('resets a single piece', () => {
    expect(withPieceReset({ Rook: 3, Queen: 1 }, 'Rook')).toEqual({ Rook: 0, Queen: 1 })
  })

  it('keeps the base within range when stepping', () => {
    expect(adjustBase(0, -1)).toBe(0)
    expect(adjustBase(3, 1)).toBe(4)
    expect(adjustBase(MAX_COOLDOWN, 1)).toBe(MAX_COOLDOWN)
  })
})

describe('initial and default states', () => {
  it('uses the default base without previous settings', () => {
    expect(stateFromCooldowns(undefined)).toEqual({ base: DEFAULT_BASE_COOLDOWN, offsets: {} })
    expect(stateFromCooldowns({})).toEqual({ base: DEFAULT_BASE_COOLDOWN, offsets: {} })
  })

  it('reproduces previous absolute cooldowns around their average', () => {
    const previous = { Knight: 2, Queen: 6, Rook: 5 } // average 4.33 -> base 4
    const state = stateFromCooldowns(previous)
    expect(state.base).toBe(4)
    expect(state.offsets).toEqual({ Knight: -2, Queen: 2, Rook: 1 })
    expect(resolveCooldowns(state, DEFS)).toEqual(previous)
  })

  it('builds the engine defaults and recognises them', () => {
    const state = defaultState(DEFS)
    expect(state.base).toBe(4)
    expect(resolveCooldowns(state, DEFS)).toEqual({ Knight: 2, Queen: 6, Rook: 4 })
    expect(defaultState([])).toEqual({ base: DEFAULT_BASE_COOLDOWN, offsets: {} })
  })

  it('treats the state as default only when all pieces follow a base equal to their defaults', () => {
    const same = [{ name: 'A', default_cooldown: 3 }, { name: 'B', default_cooldown: 3 }]
    expect(isDefaultState({ base: 3, offsets: { A: 0, B: 0 } }, same)).toBe(true)
    expect(isDefaultState({ base: 4, offsets: {} }, same)).toBe(false)
    expect(isDefaultState({ base: 3, offsets: { A: 1 } }, same)).toBe(false)
  })
})

describe('retainOffsets and resolveCooldowns', () => {
  it('keeps offsets of the remaining pieces, adds new ones at 0 and drops the rest', () => {
    expect(retainOffsets({ Rook: 2, Archbishop: 5 }, ['Rook', 'Knight'])).toEqual({ Rook: 2, Knight: 0 })
  })

  it('only resolves cooldowns for the given pieces', () => {
    const state = { base: 3, offsets: { Archbishop: 5, Rook: 1 } }
    expect(resolveCooldowns(state, [{ name: 'Rook', default_cooldown: 3 }])).toEqual({ Rook: 4 })
  })
})

describe('parseCooldownInput', () => {
  it('accepts whole and fractional numbers in range, rounding to seconds', () => {
    expect(parseCooldownInput('0')).toEqual({ ok: true, value: 0 })
    expect(parseCooldownInput(' 12 ')).toEqual({ ok: true, value: 12 })
    expect(parseCooldownInput('1.6')).toEqual({ ok: true, value: 2 })
    expect(parseCooldownInput(String(MAX_COOLDOWN))).toEqual({ ok: true, value: MAX_COOLDOWN })
    expect(parseCooldownInput('5s')).toEqual({ ok: true, value: 5 })
  })

  it('rejects empty, non-numeric, non-finite, negative and too large values', () => {
    for (const raw of ['', '  ', 'abc', 'Infinity', 'NaN', '1e999']) {
      expect(parseCooldownInput(raw).ok, raw).toBe(false)
    }
    expect(parseCooldownInput('-1')).toEqual({ ok: false, message: 'Cannot be negative.' })
    expect(parseCooldownInput('3601')).toEqual({ ok: false, message: `At most ${MAX_COOLDOWN} seconds.` })
  })
})

describe('offset editing', () => {
  it('sets, rounds and formats stored offsets', () => {
    expect(withPieceOffset({ Rook: 1 }, 'Knight', -1.4)).toEqual({ Rook: 1, Knight: -1 })
    expect(formatOffsetSeconds(2)).toBe('+2s')
    expect(formatOffsetSeconds(-3)).toBe('−3s')
    expect(formatOffsetSeconds(0)).toBe('±0s')
  })
})

describe('parseOffsetInput', () => {
  it('accepts signed seconds in the forms the field shows', () => {
    for (const [raw, value] of [['+2', 2], ['2', 2], ['-1', -1], ['−1s', -1], ['±0s', 0], [' +2 s ', 2], ['1.6', 2]] as const) {
      expect(parseOffsetInput(raw, 3), raw).toEqual({ ok: true, value })
    }
  })

  it('rejects non-numbers and offsets that push the cooldown out of range', () => {
    for (const raw of ['', '+', 'abc', 'Infinity']) {
      expect(parseOffsetInput(raw, 3).ok, raw).toBe(false)
    }
    expect(parseOffsetInput('-3', 3)).toEqual({ ok: true, value: -3 })
    expect(parseOffsetInput('-4', 3)).toEqual({ ok: false, message: 'Below 0s (base is 3s).' })
    expect(parseOffsetInput(String(MAX_COOLDOWN - 3), 3).ok).toBe(true)
    expect(parseOffsetInput(String(MAX_COOLDOWN - 2), 3)).toEqual({ ok: false, message: `At most ${MAX_COOLDOWN}s in total.` })
  })
})
