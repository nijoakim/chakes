import type { Color } from '@/services/types'
import type { Square } from './square'
import { displayToBoard } from './orientation'

// Keyboard navigation of the board grid. Focus moves in DISPLAY order (what
// the viewer sees: up is up on screen, whichever side they view from), while
// the board keeps the focused square in board space so it stays on the same
// square if the orientation changes.

/** A display coordinate: row 0 is the top row on screen, col 0 the leftmost. */
export type DisplayPos = readonly [row: number, col: number]

/** Inverse of displayToBoard (both orientations are self-inverse flips). */
export function boardToDisplay(sq: Square, rows: number, cols: number, viewer: Color): DisplayPos {
  return displayToBoard(sq[0], sq[1], rows, cols, viewer)
}

export interface NavKey {
  key: string
  /** Ctrl (or Cmd) held: Home / End jump to the first / last square of the board. */
  ctrlKey?: boolean
  metaKey?: boolean
}

/**
 * The display cell focus moves to for a navigation key, following the WAI-ARIA
 * grid pattern: arrows move one cell, Home / End go to the start / end of the
 * row, Ctrl+Home / Ctrl+End to the first / last cell, PageUp / PageDown to the
 * top / bottom of the column. Focus stops at the edges (no wrapping), so the
 * result may equal `pos`. Returns null for keys that are not navigation keys.
 */
export function navigate(pos: DisplayPos, e: NavKey, rows: number, cols: number): DisplayPos | null {
  if (rows <= 0 || cols <= 0) return null
  const clamp = (r: number, c: number): DisplayPos => [
    Math.min(rows - 1, Math.max(0, r)),
    Math.min(cols - 1, Math.max(0, c)),
  ]
  const [r, c] = pos
  const jump = e.ctrlKey || e.metaKey
  switch (e.key) {
    case 'ArrowUp': return clamp(r - 1, c)
    case 'ArrowDown': return clamp(r + 1, c)
    case 'ArrowLeft': return clamp(r, c - 1)
    case 'ArrowRight': return clamp(r, c + 1)
    case 'Home': return jump ? clamp(0, 0) : clamp(r, 0)
    case 'End': return jump ? clamp(rows - 1, cols - 1) : clamp(r, cols - 1)
    case 'PageUp': return clamp(0, c)
    case 'PageDown': return clamp(rows - 1, c)
    default: return null
  }
}

/**
 * Board-space square focus moves to from `sq` for a navigation key, or null for
 * other keys. Arrows follow the screen, so for black ArrowUp goes towards rank 1.
 */
export function navigateSquare(sq: Square, e: NavKey, rows: number, cols: number, viewer: Color): Square | null {
  const next = navigate(boardToDisplay(sq, rows, cols, viewer), e, rows, cols)
  return next && displayToBoard(next[0], next[1], rows, cols, viewer)
}
