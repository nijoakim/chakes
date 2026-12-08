import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, describeError, errorDetail } from './api'
import { getGameTypesInfo, getPieceDefs } from './catalogApi'

function mockFetch(status: number, body: string, statusText = '') {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(body, { status, statusText }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('errorDetail', () => {
  it('returns a string detail as is', () => {
    expect(errorDetail('{"detail": "Unknown game type: foo"}')).toBe('Unknown game type: foo')
  })

  it('turns a pydantic error list into readable text', () => {
    const body = JSON.stringify({
      detail: [
        { loc: ['body', 'cooldowns', 'Rook'], msg: 'Input should be less than or equal to 3600', type: 'x' },
        { loc: ['query', 'game_type'], msg: 'Field required', type: 'missing' },
        { msg: 'Something else' },
      ],
    })
    expect(errorDetail(body)).toBe(
      'cooldowns.Rook: Input should be less than or equal to 3600; game_type: Field required; Something else',
    )
  })

  it('falls back to the raw body when it is not JSON with a detail', () => {
    expect(errorDetail('Bad Gateway\n')).toBe('Bad Gateway')
    expect(errorDetail('{"error": 1}')).toBe('{"error": 1}')
    expect(errorDetail('')).toBe('')
  })
})

describe('fetchJson via the catalog calls', () => {
  it('returns the parsed body on success', async () => {
    const fetchMock = mockFetch(200, JSON.stringify({ pieces: [{ name: 'Rook', default_cooldown: 3 }] }))
    await expect(getPieceDefs('chess 960')).resolves.toEqual([{ name: 'Rook', default_cooldown: 3 }])
    expect(fetchMock).toHaveBeenCalledWith('/api/piece-defs?game_type=chess%20960', undefined)
  })

  it('throws an ApiError carrying the server detail', async () => {
    mockFetch(422, JSON.stringify({ detail: 'Unknown game type: foo' }), 'Unprocessable Entity')
    const err = await getGameTypesInfo().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(422)
    expect((err as ApiError).detail).toBe('Unknown game type: foo')
    expect((err as ApiError).message).toContain('Unknown game type: foo')
    expect(describeError(err)).toBe('Unknown game type: foo')
  })
})

describe('describeError', () => {
  it('describes network failures, empty server details and unknown errors', () => {
    expect(describeError(new TypeError('Failed to fetch'))).toMatch(/reach the server/)
    expect(describeError(new ApiError('GET /x failed: 500', 500, ''))).toBe('The server answered 500.')
    expect(describeError(new Error('boom'))).toBe('boom')
    expect(describeError('weird')).toBe('Something went wrong.')
  })
})
