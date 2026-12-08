import type { Color, Winner } from '@/services/types'
import type { SideFlags } from './types'

export const COLOR_LABELS: Record<Color, string> = { white: 'White', black: 'Black' }

/** How the game was won, read from the loser's final check flags ('' if unknown or drawn). */
export function winReason(winner: Winner, inCheck: SideFlags, inAntiCheck: SideFlags): string {
  if (winner === 'draw') return ''
  const loser: Color = winner === 'white' ? 'black' : 'white'
  const c = inCheck[loser]
  const a = inAntiCheck[loser]
  if (c && a) return 'by checkmate & anti-checkmate'
  if (c) return 'by checkmate'
  if (a) return 'by anti-checkmate'
  return ''
}

export type Outcome = 'won' | 'lost' | 'draw' | 'neutral'

export interface ResultText {
  outcome: Outcome
  headline: string
  summary: string
}

/** What GameResult shows for a decided game, from the viewer's side (null: spectator). */
export function describeResult(
  winner: Winner,
  playerColor: Color | null,
  inCheck: SideFlags,
  inAntiCheck: SideFlags,
): ResultText {
  if (winner === 'draw') {
    return { outcome: 'draw', headline: 'Draw', summary: 'Neither side wins.' }
  }
  const reason = winReason(winner, inCheck, inAntiCheck)
  const winnerWins = `${COLOR_LABELS[winner]} wins`
  if (playerColor) {
    // Players: "You won!" / "You lost", then "White wins by checkmate".
    return {
      outcome: playerColor === winner ? 'won' : 'lost',
      headline: playerColor === winner ? 'You won!' : 'You lost',
      summary: reason ? `${winnerWins} ${reason}` : winnerWins,
    }
  }
  // Spectators (headline already names the winner): "By checkmate", or just
  // "Game over" when the reason is unknown.
  return {
    outcome: 'neutral',
    headline: winnerWins,
    summary: reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : 'Game over',
  }
}
