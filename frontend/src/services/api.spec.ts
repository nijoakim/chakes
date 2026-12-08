import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createGame, describeError, fetchJson, formatDetail } from './api'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('formatDetail', () => {
  it('passes strings through', () => {
    expect(formatDetail('Only seated players can start a game.')).toBe('Only seated players can start a game.')
  })

  it('flattens a pydantic error list', () => {
    expect(formatDetail([
      { loc: ['body', 'cooldowns', 'Queen'], msg: 'Input should be greater than 0', type: 'greater_than' },
      { loc: ['body', 'game_type'], msg: 'Unknown game type' },
    ])).toBe('cooldowns.Queen: Input should be greater than 0; game_type: Unknown game type')
  })
})

describe('fetchJson / createGame', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('sends the session token and settings', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { game_id: 'g1' }))
    const id = await createGame('my lobby', 'tok/1', { gameType: 'orthodox', cooldowns: { Queen: 3 }, upsideDown: true })
    expect(id).toBe('g1')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/lobby/my%20lobby/game?token=tok%2F1')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ game_type: 'orthodox', cooldowns: { Queen: 3 }, upside_down: true })
  })

  it('surfaces a 403 detail', async () => {
    fetchMock.mockResolvedValue(jsonResponse(403, { detail: 'Only seated players can start a game.' }))
    const err = await fetchJson('/x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(403)
    expect(describeError(err)).toBe('Only seated players can start a game.')
  })

  it('surfaces a 422 validation list readably', async () => {
    fetchMock.mockResolvedValue(jsonResponse(422, { detail: [{ loc: ['body', 'cooldowns'], msg: 'bad value' }] }))
    const err = await fetchJson('/x').catch((e: unknown) => e)
    expect(describeError(err)).toBe('cooldowns: bad value')
  })

  it('describes network failures', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const err = await fetchJson('/x').catch((e: unknown) => e)
    expect(describeError(err)).toMatch(/reach the server/)
  })
})
