// REST calls for the game-setup screen: game types with descriptions, piece
// definitions, per-piece movement guides and the starting-position preview.

import { fetchJson } from './api'
import type { InitialBoardResponse, PieceDef } from './types'
import type { GameTypesResponse, PieceGuide } from './catalogTypes'

export function getGameTypesInfo(): Promise<GameTypesResponse> {
  return fetchJson<GameTypesResponse>('/api/game-types')
}

/** Pieces of a game type with their default cooldowns. */
export async function getPieceDefs(gameType: string): Promise<PieceDef[]> {
  const data = await fetchJson<{ pieces: PieceDef[] }>(
    `/api/piece-defs?game_type=${encodeURIComponent(gameType)}`,
  )
  return data.pieces
}

export async function getPieceGuide(gameType: string): Promise<PieceGuide[]> {
  const data = await fetchJson<{ pieces: PieceGuide[] }>(
    `/api/piece-guide?game_type=${encodeURIComponent(gameType)}`,
  )
  return data.pieces
}

/** Starting position exactly as the game will be created (honours upside-down). */
export function getSetupPreview(gameType: string, upsideDown: boolean): Promise<InitialBoardResponse> {
  const params = new URLSearchParams({ game_type: gameType })
  if (upsideDown) params.set('upside_down', 'true')
  return fetchJson<InitialBoardResponse>(`/api/setup-preview?${params}`)
}
