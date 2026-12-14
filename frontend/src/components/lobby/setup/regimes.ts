// Where a set of cooldowns sits in the game's "phase space": a few named
// regions along independent dimensions, each with a short explanation, for
// the play-style badges of the cooldown editor.
//
// Dimensions:
//   pace   — typical cooldown vs human reaction time (~1s)
//   king   — the King's cooldown vs the fastest piece that can check it
//   pieces — strong pieces' cooldown vs minor pieces'
//   pawns  — optional flags (no en passant, pawn races)
//
// The rules behind the texts: a piece rests after moving and cannot move,
// capture or flee meanwhile; but threats to the king ignore cooldowns (a
// resting piece still gives check), and while in check only moves that end
// it are legal. The thresholds assume roughly one second to see and answer
// a threat, and are a starting point for playtesting, not measurements.

export type RegimeDimension = 'pace' | 'king' | 'pieces' | 'pawns'

export interface Regime {
  dimension: RegimeDimension
  /** Short name of the dimension, e.g. "Pace". */
  dimensionLabel: string
  /** Stable id of the region within its dimension, e.g. "reflex". */
  id: string
  /** Name of the region, e.g. "Reflex". */
  label: string
  /** What being in this region means for play. */
  info: string
  /** How the region was determined from the current cooldowns. */
  measure: string
  /** Matters little in the current setup (everything recovers faster than anyone reacts). */
  muted: boolean
}

/** At or below this typical cooldown, pieces recover before anyone can react. */
export const REFLEX_MAX = 1
/** At or above this typical cooldown, players mostly wait on timers. */
export const STRATEGIC_MIN = 10

const ROYAL = new Set(['King', 'Anti-King'])
/** Pieces counted as "strong" (queen-like) for the piece gradient. */
const STRONG = ['Queen', 'Amazon', 'Chancellor', 'Archbishop']
/** Pieces counted as "minor" for the piece gradient and pawn races. */
const MINOR = ['Knight', 'Bishop']

const isPawn = (name: string) => name.includes('Pawn')

const KING_IN_CHECK = 'While in check you may only make moves that end it, and a resting piece still gives check.'
/** Shown on muted badges. */
export const MUTED_NOTE = 'At Reflex pace this matters less: pieces recover before anyone can react.'

interface RegionText { label: string; info: string }

export const PACE_REGIONS: Record<'reflex' | 'realtime' | 'strategic', RegionText> = {
  reflex: {
    label: 'Reflex',
    info: 'Pieces recover faster than anyone can react. A piece can capture and slip away before it can be punished, '
      + 'and a threat is as good as a capture. Hand speed and connection decide.',
  },
  realtime: {
    label: 'Real-time',
    info: 'You play as fast as you can think; the cooldown mainly stops you from reusing one piece. '
      + 'A piece that just moved is exposed for a few seconds, so strike right after your opponent moves their defenders.',
  },
  strategic: {
    label: 'Strategic',
    info: 'You spend time waiting on timers. Every piece is its own stream of moves, so how many pieces you have '
      + 'matters as much as how strong they are. Everything starts ready, so the opening is a burst of planned moves.',
  },
}

export const KING_REGIONS: Record<'nimble' | 'standoff' | 'hunted', RegionText> = {
  nimble: {
    label: 'Nimble king',
    info: 'The king outruns checks, which only freeze you briefly. Mating needs a full net, as in normal chess. '
      + 'A very fast king is a fighting piece, since it cannot be captured.',
  },
  standoff: {
    label: 'Standoff',
    info: 'King and attackers recover equally fast. Checks are dangerous, and the attacker usually wins the timing: '
      + 'they planned the check, you have to react to it.',
  },
  hunted: {
    label: 'Hunted king',
    info: 'Checks can be chained: each one freezes all your other moves until the king has recovered, '
      + 'so a single attacker can often decide the game. Castling is risky.',
  },
}

export const PIECE_REGIONS: Record<'heavy' | 'flat' | 'rampage', RegionText> = {
  heavy: {
    label: 'Heavy hitters',
    info: 'Moving a strong piece is a commitment: it cannot escape for a while. Pawns and minor pieces set the pace. '
      + 'A slow queen still gives check just as well.',
  },
  flat: {
    label: 'Flat',
    info: 'All pieces recover equally fast and differ only in how they move. The faster the game, the more the strong pieces dominate.',
  },
  rampage: {
    label: 'Rampage',
    info: 'Strong pieces strike and get away. Whoever activates their queen first is ahead, and trading queens decides the game.',
  },
}

export const PAWN_FLAGS: Record<'no-en-passant' | 'pawn-races', RegionText> = {
  'no-en-passant': {
    label: 'No en passant',
    info: 'A pawn can only be taken en passant while it rests after its double step. With no pawn cooldown, never.',
  },
  'pawn-races': {
    label: 'Pawn races',
    info: 'Pawns recover faster than the minor pieces chasing them: a passed pawn outruns its hunters, '
      + 'and endgames become promotion races.',
  },
}

function seconds(v: number): string {
  return `${Number.isInteger(v) ? v : v.toFixed(1)}s`
}

function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function names(list: string[]): string {
  return list.length <= 3 ? list.join(', ') : `${list.slice(0, 3).join(', ')} +${list.length - 3}`
}

/** Average cooldown of the given pieces that are present, with their names; null if none is. */
function group(cooldowns: Record<string, number>, members: readonly string[]): { avg: number; names: string[] } | null {
  const present = members.filter((n) => n in cooldowns)
  return present.length ? { avg: average(present.map((n) => cooldowns[n]!)), names: present } : null
}

/**
 * The regions the given cooldowns (seconds per piece name) fall into, in
 * display order: pace, king, pieces, then any pawn flags. Dimensions that do
 * not apply to the pieces present (no King, no strong or minor pieces) are left out.
 */
export function cooldownRegimes(cooldowns: Record<string, number>): Regime[] {
  const entries = Object.entries(cooldowns)
  if (entries.length === 0) return []
  const out: Regime[] = []

  // Pace
  const typical = median(entries.map(([, v]) => v))
  const paceId = typical <= REFLEX_MAX ? 'reflex' : typical >= STRATEGIC_MIN ? 'strategic' : 'realtime'
  const reflex = paceId === 'reflex'
  out.push({
    dimension: 'pace',
    dimensionLabel: 'Pace',
    id: paceId,
    ...PACE_REGIONS[paceId],
    measure: `Typical cooldown ${seconds(typical)}. Reflex ≤ ${REFLEX_MAX}s, Real-time up to ${STRATEGIC_MIN - 1}s, Strategic ≥ ${STRATEGIC_MIN}s.`,
    muted: false,
  })

  // King agility
  const king = cooldowns['King']
  const attackers = entries.filter(([n]) => !ROYAL.has(n) && !isPawn(n))
  if (king !== undefined && attackers.length) {
    const fastest = Math.min(...attackers.map(([, v]) => v))
    const fastestNames = attackers.filter(([, v]) => v === fastest).map(([n]) => n)
    const kingId = king < fastest ? 'nimble' : king > fastest ? 'hunted' : 'standoff'
    out.push({
      dimension: 'king',
      dimensionLabel: 'King',
      id: kingId,
      label: KING_REGIONS[kingId].label,
      info: `${KING_REGIONS[kingId].info} ${KING_IN_CHECK}`,
      measure: `King ${seconds(king)}; fastest attacker ${seconds(fastest)} (${names(fastestNames)}).`,
      muted: reflex,
    })
  }

  // Piece gradient
  const strong = group(cooldowns, STRONG)
  const minor = group(cooldowns, MINOR)
  if (strong && minor) {
    const pieceId = strong.avg > minor.avg ? 'heavy' : strong.avg < minor.avg ? 'rampage' : 'flat'
    out.push({
      dimension: 'pieces',
      dimensionLabel: 'Pieces',
      id: pieceId,
      ...PIECE_REGIONS[pieceId],
      measure: `Strong pieces ${seconds(strong.avg)} (${names(strong.names)}); minor pieces ${seconds(minor.avg)} (${names(minor.names)}).`,
      muted: reflex,
    })
  }

  // Pawn flags
  const pawn = cooldowns['Pawn']
  if (pawn === 0) {
    out.push({
      dimension: 'pawns',
      dimensionLabel: 'Pawns',
      id: 'no-en-passant',
      ...PAWN_FLAGS['no-en-passant'],
      measure: 'Pawn 0s.',
      muted: false,
    })
  }
  const pawns = entries.filter(([n]) => isPawn(n))
  if (pawns.length && minor) {
    const slowestPawn = Math.max(...pawns.map(([, v]) => v))
    if (slowestPawn < minor.avg) {
      out.push({
        dimension: 'pawns',
        dimensionLabel: 'Pawns',
        id: 'pawn-races',
        ...PAWN_FLAGS['pawn-races'],
        measure: `${names(pawns.map(([n]) => n))} ${seconds(slowestPawn)}; minor pieces ${seconds(minor.avg)}.`,
        muted: reflex,
      })
    }
  }

  return out
}

