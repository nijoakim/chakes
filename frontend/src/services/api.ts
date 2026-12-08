import type { LobbyListResponse } from './types'
import type { GameSettings } from '@/chakes/types'

/**
 * Thrown for non-2xx responses. Network failures surface as the `fetch` TypeError.
 * `detail` is the server's human-readable error: FastAPI's `{"detail": "..."}`
 * string, a validation error list flattened to text, or else the raw body.
 */
export class ApiError extends Error {
  readonly status: number
  readonly detail: string

  constructor(message: string, status: number, detail: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

/** One entry of a FastAPI / pydantic validation error list (`422`). */
interface ValidationIssue {
  loc?: unknown
  msg?: unknown
}

function formatIssue(issue: ValidationIssue): string {
  const msg = typeof issue.msg === 'string' ? issue.msg : JSON.stringify(issue)
  // loc is e.g. ['body', 'cooldowns', 'Queen']; the 'body'/'query' prefix is noise.
  const loc = Array.isArray(issue.loc)
    ? issue.loc.filter((p) => p !== 'body' && p !== 'query' && p !== 'path').join('.')
    : ''
  return loc ? `${loc}: ${msg}` : msg
}

/** Human-readable form of a FastAPI `detail` value (string or validation error list). */
export function formatDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((d) => (d && typeof d === 'object' ? formatIssue(d as ValidationIssue) : String(d)))
      .join('; ')
  }
  return detail == null ? '' : JSON.stringify(detail)
}

/** Readable error text from a response body: FastAPI's `detail`, else the raw body. */
export function errorDetail(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body)
    if (parsed && typeof parsed === 'object' && 'detail' in parsed) {
      const text = formatDetail(parsed.detail)
      if (text) return text
    }
  } catch {
    // not JSON; fall through to the raw body
  }
  return body.trim()
}

/** Message for showing a failed request to the user. */
export function describeError(e: unknown): string {
  if (e instanceof ApiError) return e.detail || `The server answered ${e.status}.`
  // fetch() rejects with a TypeError when the server can't be reached.
  if (e instanceof TypeError) return "Couldn't reach the server. Check your connection and try again."
  if (e instanceof Error && e.message) return e.message
  return 'Something went wrong.'
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) {
    const detail = errorDetail(await res.text().catch(() => ''))
    throw new ApiError(
      `${init?.method ?? 'GET'} ${url} failed: ${res.status} ${res.statusText}${detail ? ` — ${detail}` : ''}`,
      res.status,
      detail,
    )
  }
  return (await res.json()) as T
}

/** Create a lobby. Rejects with ApiError 409 if the name is taken, 422 if it is invalid. */
export async function createLobby(name?: string): Promise<string> {
  const url = name ? `/api/lobby?name=${encodeURIComponent(name)}` : '/api/lobby'
  const data = await fetchJson<{ lobby: string }>(url, { method: 'POST' })
  return String(data.lobby)
}

/**
 * Start a new game in a lobby (replacing any current one). Only a seated
 * player may: `token` is this client's session token. Rejects with ApiError
 * 403 (not seated), 404 (no such lobby) or 422 (invalid settings).
 */
export async function createGame(lobbyName: string, token: string, settings: GameSettings): Promise<string> {
  const body = JSON.stringify({
    game_type: settings.gameType,
    cooldowns: settings.cooldowns,
    upside_down: settings.upsideDown,
  })
  const url = `/api/lobby/${encodeURIComponent(lobbyName)}/game?token=${encodeURIComponent(token)}`
  const data = await fetchJson<{ game_id: string }>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
  return String(data.game_id)
}

export function listLobbies(init?: RequestInit): Promise<LobbyListResponse> {
  return fetchJson<LobbyListResponse>('/api/lobby', { cache: 'no-store', ...init })
}
