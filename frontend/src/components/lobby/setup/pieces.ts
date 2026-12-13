import type { PieceDef } from '@/services/types'

const ORTHODOX_PIECES = new Set(['Pawn', 'Rook', 'Knight', 'Bishop', 'Queen', 'King'])

/** A piece that is not part of orthodox chess. */
export function isFairy(name: string): boolean {
  return !ORTHODOX_PIECES.has(name)
}

/** Pieces in display order (alphabetical). */
export function sortPieceDefs(defs: readonly PieceDef[]): PieceDef[] {
  return [...defs].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The piece to show in the guide: `current` if the variant has it, otherwise
 * the variant's signature (first fairy) piece, then the Knight, then any.
 */
export function guidePieceFor(defs: readonly PieceDef[], current: string | null): string | null {
  if (current && defs.some((p) => p.name === current)) return current
  return defs.find((p) => isFairy(p.name))?.name
    ?? defs.find((p) => p.name === 'Knight')?.name
    ?? defs[0]?.name
    ?? null
}

/**
 * The piece drawn on a variant's tile in the variant picker: what sets the
 * variant apart. `null` means the variant is drawn with an icon instead (Chess
 * 960's shuffle). Variants not listed here fall back to the Knight.
 */
const VARIANT_EMBLEMS: Record<string, string | null> = {
  orthodox: 'King',
  chess960: null,
  berolina: 'Berolina Pawn',
  anti_king: 'Anti-King',
  knighted: 'Chancellor',
}

export function variantEmblem(gameType: string): string | null {
  return gameType in VARIANT_EMBLEMS ? VARIANT_EMBLEMS[gameType]! : 'Knight'
}
