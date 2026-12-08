import type { Color, PieceInstance } from '@/services/types'
import type { Square } from './square'

// Text for the board's accessible names and live announcements. Kept terse:
// a screen reader reads the square name on every arrow key press.

/**
 * File labels in column order: a–z, A–Z, then Greek α–ω (76 in all; see the
 * README's "Board coordinate system").
 */
export const FILE_LABELS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZαβγδεζηθικλμνξοπρστυφχψω'

/** Label of a column; '?' beyond the alphabet. */
export function fileLabel(col: number): string {
  return FILE_LABELS[col] ?? '?'
}

/** Chess-notation name of a square, e.g. "e4" (files per fileLabel, ranks 1–N). */
export function squareName([r, c]: Square): string {
  const file = FILE_LABELS[c]
  // Past the alphabet, spell the file out so the name stays unambiguous.
  return file ? `${file}${r + 1}` : `file ${c + 1} rank ${r + 1}`
}

const COLOR_NAMES: Record<Color, string> = { white: 'White', black: 'Black' }

/** "White Knight". */
export function pieceName(piece: PieceInstance): string {
  return `${COLOR_NAMES[piece.owner]} ${piece.name}`
}

export interface SquareState {
  square: Square
  piece: PieceInstance | null
  /** A legal destination of the selected piece. */
  legal: boolean
  onCooldown: boolean
  alert: 'check' | 'anti-check' | null
}

/**
 * Accessible name of a board square: coordinate, piece (or "empty") and the
 * states that matter for play, e.g. "e4, White Knight, on cooldown". Selection
 * is conveyed separately through aria-selected.
 */
export function squareLabel(s: SquareState): string {
  const parts = [squareName(s.square), s.piece ? pieceName(s.piece) : 'empty']
  if (s.alert === 'check') parts.push('in check')
  if (s.alert === 'anti-check') parts.push('in anti-check')
  if (s.piece && s.onCooldown) parts.push('on cooldown')
  if (s.legal) parts.push(s.piece ? 'legal capture' : 'legal move')
  return parts.join(', ')
}

/** "White Knight g1 to f3", or "Move g1 to f3" when the piece is unknown. */
export function moveAnnouncement(from: Square, to: Square, piece: PieceInstance | null): string {
  return `${piece ? pieceName(piece) : 'Move'} ${squareName(from)} to ${squareName(to)}`
}

function legalCount(legal: ReadonlySet<string> | null): string {
  if (legal === null) return ''
  return legal.size === 1 ? '1 legal move' : `${legal.size} legal moves`
}

/**
 * "Selected White Knight g1, 2 legal moves"; the count is left out while the
 * legal moves are not known yet (null).
 */
export function selectionAnnouncement(
  square: Square,
  piece: PieceInstance | null,
  legal: ReadonlySet<string> | null,
): string {
  const what = piece ? `${pieceName(piece)} ${squareName(square)}` : squareName(square)
  const count = legalCount(legal)
  return count ? `Selected ${what}, ${count}` : `Selected ${what}`
}

/** Announced when the selection's legal moves arrive after the selection itself. */
export function legalMovesAnnouncement(legal: ReadonlySet<string>): string {
  return legalCount(legal)
}

/** Instructions for keyboard play, referenced by the board's aria-describedby. */
export const BOARD_INSTRUCTIONS =
  'Arrow keys move between squares; Home and End go to the start and end of a row, '
  + 'Control+Home and Control+End to the corners. '
  + 'Enter or Space selects a piece, or moves the selected piece to the focused square. '
  + 'Shift+Enter sends the move without checking whether it is legal. '
  + 'Escape clears the selection.'
