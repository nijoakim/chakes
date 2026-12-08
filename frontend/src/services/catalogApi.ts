// REST calls for the game-setup screen: game types with descriptions, piece
// definitions, per-piece movement guides and the starting-position preview.

import { ApiError } from './api'
import type { InitialBoardResponse, PieceDef } from './types'
import type { GameTypesResponse, PieceGuide } from './catalogTypes'

/** Path of one pydantic/FastAPI validation error, without the leading 'body'/'query'/... part. */
function formatLoc(loc: unknown): string {
  if (!Array.isArray(loc)) return ''
  const parts = loc.map(String)
  if (['body', 'query', 'path', 'header', 'cookie'].includes(parts[0] ?? '')) parts.shift()
  return parts.join('.')
}

/**
 * Human-readable text for a FastAPI error body: the `detail` string, or the
 * entries of a pydantic validation-error list (`[{loc, msg, ...}]`) joined as
 * "field: message; ...". Falls back to the raw body when it is not such JSON.
 */
export function errorDetail(body: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return body.trim()
  }
  if (!parsed || typeof parsed !== 'object' || !('detail' in parsed)) return body.trim()
  const { detail } = parsed
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const lines = detail.map((item: unknown) => {
      if (item && typeof item === 'object' && 'msg' in item && typeof item.msg === 'string') {
        const loc = 'loc' in item ? formatLoc(item.loc) : ''
        return loc ? `${loc}: ${item.msg}` : item.msg
      }
      return typeof item === 'string' ? item : JSON.stringify(item)
    })
    return lines.join('; ')
  }
  return JSON.stringify(detail)
}

/** A short message for showing a failed request to the user. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.detail || err.message
  if (err instanceof TypeError) return 'Could not reach the server. Check your connection.'
  if (err instanceof Error && err.message) return err.message
  return 'Something went wrong.'
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) {
    const detail = errorDetail(await res.text().catch(() => ''))
    throw new ApiError(
      `GET ${url} failed: ${res.status} ${res.statusText}${detail ? ` — ${detail}` : ''}`,
      res.status,
      detail,
    )
  }
  return (await res.json()) as T
}

export function getGameTypesInfo(): Promise<GameTypesResponse> {
  return getJson<GameTypesResponse>('/api/game-types')
}

/** Pieces of a game type with their default cooldowns. */
export async function getPieceDefs(gameType: string): Promise<PieceDef[]> {
  const data = await getJson<{ pieces: PieceDef[] }>(
    `/api/piece-defs?game_type=${encodeURIComponent(gameType)}`,
  )
  return data.pieces
}

export async function getPieceGuide(gameType: string): Promise<PieceGuide[]> {
  const data = await getJson<{ pieces: PieceGuide[] }>(
    `/api/piece-guide?game_type=${encodeURIComponent(gameType)}`,
  )
  return data.pieces
}

/** Starting position exactly as the game will be created (honours upside-down). */
export function getSetupPreview(gameType: string, upsideDown: boolean): Promise<InitialBoardResponse> {
  const params = new URLSearchParams({ game_type: gameType })
  if (upsideDown) params.set('upside_down', 'true')
  return getJson<InitialBoardResponse>(`/api/setup-preview?${params}`)
}
