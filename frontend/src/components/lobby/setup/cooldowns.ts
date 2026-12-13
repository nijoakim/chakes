// Cooldown settings of the game-setup screen, as plain functions.
//
// The user edits one base cooldown plus, per piece, an offset from it: a piece
// with offset 0 follows the base, any other offset is an override. The
// concrete cooldown sent to the server is base + offset, clamped to the range
// the server accepts and rounded to whole seconds (the engine stores ints).

import type { PieceDef } from '@/services/types'

export const DEFAULT_BASE_COOLDOWN = 3
/** Largest cooldown in seconds the server accepts. */
export const MAX_COOLDOWN = 3600

/** Offset from the base cooldown per piece name (missing = 0 = follows the base). */
export type CooldownOffsets = Record<string, number>

export interface CooldownState {
  base: number
  offsets: CooldownOffsets
}

/** Round to whole seconds and clamp to [0, MAX_COOLDOWN]. */
export function clampCooldown(v: number): number {
  return Math.min(MAX_COOLDOWN, Math.max(0, Math.round(v)))
}

/** The cooldown that is in effect for a piece. */
export function concreteCooldown(state: CooldownState, name: string): number {
  return clampCooldown(state.base + (state.offsets[name] ?? 0))
}

/** Offsets with `name` set so that its concrete cooldown is `concrete`. */
export function withPieceCooldown(state: CooldownState, name: string, concrete: number): CooldownOffsets {
  return { ...state.offsets, [name]: clampCooldown(concrete) - state.base }
}

/** Offsets with `name` set to `offset` whole seconds from the base. */
export function withPieceOffset(offsets: CooldownOffsets, name: string, offset: number): CooldownOffsets {
  return { ...offsets, [name]: Math.round(offset) }
}

/** Offsets with `name` back to following the base. */
export function withPieceReset(offsets: CooldownOffsets, name: string): CooldownOffsets {
  return { ...offsets, [name]: 0 }
}

export function isOverride(offsets: CooldownOffsets, name: string): boolean {
  return (offsets[name] ?? 0) !== 0
}

/** Difference to the base actually in effect (after clamping), e.g. "+2", "−1", "±0". */
export function formatOffset(state: CooldownState, name: string): string {
  const d = concreteCooldown(state, name) - state.base
  if (d === 0) return '±0'
  return d > 0 ? `+${d}` : `−${-d}`
}

/** A stored offset as the user edits it: "+2s", "−1s", "±0s". */
export function formatOffsetSeconds(offset: number): string {
  if (offset === 0) return '±0s'
  return offset > 0 ? `+${offset}s` : `−${-offset}s`
}

/** Base cooldown moved by `delta`, kept within range. */
export function adjustBase(base: number, delta: number): number {
  return clampCooldown(base + delta)
}

/**
 * Editor state reproducing previously used absolute cooldowns: the base is
 * their (rounded) average, each piece offset to its own value.
 */
export function stateFromCooldowns(cooldowns: Record<string, number> | undefined): CooldownState {
  const values = Object.values(cooldowns ?? {})
  const base = values.length > 0
    ? clampCooldown(values.reduce((a, b) => a + b, 0) / values.length)
    : DEFAULT_BASE_COOLDOWN
  const offsets = Object.fromEntries(
    Object.entries(cooldowns ?? {}).map(([name, v]) => [name, clampCooldown(v) - base]),
  )
  return { base, offsets }
}

/** Engine defaults: base = their average, each piece offset to its own default. */
export function defaultState(defs: readonly PieceDef[]): CooldownState {
  return stateFromCooldowns(Object.fromEntries(defs.map((p) => [p.name, p.default_cooldown])))
}

/** Keep the offsets of the given pieces (0 for new ones), dropping all others. */
export function retainOffsets(offsets: CooldownOffsets, names: readonly string[]): CooldownOffsets {
  return Object.fromEntries(names.map((name) => [name, offsets[name] ?? 0]))
}

/** Whether every piece is at its engine default and none is overridden. */
export function isDefaultState(state: CooldownState, defs: readonly PieceDef[]): boolean {
  return defs.every((p) => concreteCooldown(state, p.name) === p.default_cooldown)
    && Object.values(state.offsets).every((o) => o === 0)
}

/** The cooldowns to send for exactly these pieces. */
export function resolveCooldowns(state: CooldownState, defs: readonly PieceDef[]): Record<string, number> {
  return Object.fromEntries(defs.map((p) => [p.name, concreteCooldown(state, p.name)]))
}

export type CooldownParse =
  | { ok: true; value: number }
  | { ok: false; message: string }

/** Validate what the user typed into a cooldown field ("5" or "5s"). */
export function parseCooldownInput(raw: string): CooldownParse {
  const text = raw.trim().replace(/\s*s$/i, '')
  if (text === '') return { ok: false, message: 'Enter a number of seconds.' }
  const value = Number(text)
  if (!Number.isFinite(value)) return { ok: false, message: 'Enter a number of seconds.' }
  if (value < 0) return { ok: false, message: 'Cannot be negative.' }
  if (value > MAX_COOLDOWN) return { ok: false, message: `At most ${MAX_COOLDOWN} seconds.` }
  return { ok: true, value: Math.round(value) }
}

/**
 * Validate what the user typed into a piece's offset field ("+2", "-1s",
 * "−3", "2", "±0"), given the current base: the resulting cooldown must stay
 * within [0, MAX_COOLDOWN].
 */
export function parseOffsetInput(raw: string, base: number): CooldownParse {
  const text = raw.replace(/\s+/g, '').replace(/^±/, '').replace(/^[−–]/, '-').replace(/s$/i, '')
  const value = Number(text)
  if (text === '' || !Number.isFinite(value)) return { ok: false, message: 'Enter seconds, e.g. +2 or −1.' }
  const offset = Math.round(value)
  if (base + offset < 0) return { ok: false, message: `Below 0s (base is ${base}s).` }
  if (base + offset > MAX_COOLDOWN) return { ok: false, message: `At most ${MAX_COOLDOWN}s in total.` }
  return { ok: true, value: offset }
}
