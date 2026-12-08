import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useGameStore } from './game'
import { useSessionStore } from './session'
import { MockWebSocket } from '@/services/__tests__/mockWebSocket'

const WHITE_KING: [number, number] = [0, 0]

/** Full game state: white king a1 (may go to b1), black king b2. */
function fullState(gameId: string, extra: Record<string, unknown> = {}) {
  return {
    board: [[{ name: 'King', owner: 'white' }, null], [null, { name: 'King', owner: 'black' }]],
    cooldowns: [[0, 0], [0, 0]],
    game_id: gameId,
    version: 1,
    white_in_check: false,
    black_in_check: false,
    max_cooldowns: { King: 1 },
    piece_names: ['King', 'Queen', 'Rook'],
    promotion_pieces: ['Queen', 'Rook'],
    legal_moves: { '0,0': [[1, 0]] },
    ...extra,
  }
}

describe('game store', () => {
  let game: ReturnType<typeof useGameStore>
  let ws: MockWebSocket

  function join(gameId: string | null = 'g1', extra: Record<string, unknown> = {}) {
    ws = MockWebSocket.last
    ws.serverOpen()
    ws.serverSend({ color: 'white' })
    if (gameId) ws.serverSend(fullState(gameId, extra))
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', MockWebSocket)
    MockWebSocket.reset()
    setActivePinia(createPinia())
    game = useGameStore()
    game.connect('lobby')
  })

  afterEach(() => {
    game.disconnect()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe('connection loss', () => {
    it('tracks rtt from the first pong', () => {
      join()
      const ping = ws.sentOfType('ping')[0]
      vi.advanceTimersByTime(30)
      ws.serverSend({ type: 'pong', id: ping.id })
      expect(game.rtt).toBeGreaterThanOrEqual(30)
    })

    it('exposes the connection state', () => {
      expect(game.connection.status).toBe('connecting')
      join()
      expect(game.connection.status).toBe('open')
      ws.serverClose(1006)
      expect(game.connection).toEqual({ status: 'reconnecting', reason: 'Connection lost.' })
    })

    it('stops waiting for in-flight moves when the connection drops', () => {
      join()
      game.setLatencyHiding(false)
      game.handleSquareClick(WHITE_KING)
      expect(game.legalMoves).toEqual(new Set(['0,1']))
      game.handleSquareClick([0, 1]) // move; no move_result yet
      expect(ws.sentOfType('move')).toHaveLength(1)

      // While the move is unresolved, cached moves are not trusted.
      game.handleSquareClick(WHITE_KING)
      expect(game.legalMoves).toBeNull()

      ws.serverClose(1006)
      expect(game.rtt).toBeNull()
      expect(game.selected).toBeNull()
      game.handleSquareClick(WHITE_KING)
      expect(game.legalMoves).toEqual(new Set(['0,1']))
    })

    it('drops the optimistic overlay of in-flight moves when the connection drops', () => {
      join()
      game.setLatencyHiding(true)
      game.handleSquareClick(WHITE_KING)
      game.handleSquareClick([0, 1])
      expect(game.board[0][1]).toMatchObject({ name: 'King', pending: true })
      ws.serverClose(1006)
      expect(game.board[0][0]).toEqual({ name: 'King', owner: 'white' })
      expect(game.board[0][1]).toBeNull()
    })

    it('rejects (not queues) moves made while disconnected', () => {
      join()
      game.handleSquareClick(WHITE_KING)
      ws.serverClose(1006)
      game.handleSquareClick(WHITE_KING)
      game.handleSquareClick([0, 1])
      expect(game.rejectedSquares).toEqual(new Set(['0,0', '0,1']))
      vi.advanceTimersByTime(500) // reconnect
      MockWebSocket.last.serverOpen()
      expect(MockWebSocket.last.sentOfType('move')).toHaveLength(0)
    })

    it('resyncs from the rejoin messages', () => {
      join()
      ws.serverClose(1006)
      vi.advanceTimersByTime(500)
      expect(MockWebSocket.instances).toHaveLength(2)
      join('g1', { version: 5, board: [[null, { name: 'King', owner: 'white' }], [null, { name: 'King', owner: 'black' }]] })
      expect(game.connection.status).toBe('open')
      expect(game.gameId).toBe('g1')
      expect(game.board[0][1]).toMatchObject({ name: 'King', owner: 'white' })
    })

    it('leaves the old game if the rejoined lobby has none', () => {
      join()
      ws.serverClose(1006)
      vi.advanceTimersByTime(500)
      join(null)
      // The store pinged on open; the pong arrives before any game state.
      const ping = ws.sentOfType('ping')[0]
      ws.serverSend({ type: 'pong', id: ping.id })
      expect(game.gameId).toBeNull()
      expect(game.role).toBe('white')
    })

    it('shows terminal closes and stops', () => {
      ws = MockWebSocket.last
      ws.serverClose(4400, 'Invalid lobby name.')
      expect(game.connection).toEqual({ status: 'closed', reason: 'Invalid lobby name.' })
      vi.advanceTimersByTime(60_000)
      expect(MockWebSocket.instances).toHaveLength(1)
    })

    it('does not reconnect after leaving the lobby', () => {
      join()
      game.disconnect()
      expect(game.connection.status).toBe('idle')
      vi.advanceTimersByTime(60_000)
      expect(MockWebSocket.instances).toHaveLength(1)
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('promotion pieces', () => {
    it('uses the server list and replaces it for a new game', () => {
      join('g1')
      expect(game.promotionPieces).toEqual(['Queen', 'Rook'])
      expect(game.selectedPromotion).toBe('Queen')
      game.selectedPromotion = 'Rook'

      // A move push of the same game carries no promotion list: keep it.
      ws.serverSend({ board: fullState('g1').board, cooldowns: [[0, 0], [0, 0]], game_id: 'g1', version: 2 })
      expect(game.promotionPieces).toEqual(['Queen', 'Rook'])

      // Rematch into another variant (sent to every player, host or not).
      ws.serverSend(fullState('g2', { promotion_pieces: ['Amazon', 'Knight'] }))
      expect(game.gameId).toBe('g2')
      expect(game.promotionPieces).toEqual(['Amazon', 'Knight'])
      expect(game.selectedPromotion).toBe('Amazon')

      // Keeps the player's choice when the new game offers it.
      game.selectedPromotion = 'Knight'
      ws.serverSend(fullState('g3', { promotion_pieces: ['Queen', 'Knight'] }))
      expect(game.selectedPromotion).toBe('Knight')
    })

    it('clears the list for a new game that has none', () => {
      join('g1')
      ws.serverSend(fullState('g2', { promotion_pieces: undefined }))
      expect(game.promotionPieces).toEqual([])
    })
  })

  describe('winner', () => {
    it('accepts a draw', () => {
      join('g1', { winner: 'draw' })
      expect(game.winner).toBe('draw')
    })
  })

  describe('startNewGame', () => {
    it('keeps the current game until the new one arrives, and on failure', async () => {
      join('g1', { winner: 'white' })
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ detail: 'Only seated players can start a game.' }), { status: 403 }),
      )
      vi.stubGlobal('fetch', fetchMock)
      const settings = { gameType: 'orthodox', cooldowns: {}, upsideDown: false }
      const pending = game.startNewGame(settings)
      expect(game.gameId).toBe('g1') // no local reset before the request
      await expect(pending).rejects.toMatchObject({ status: 403 })
      expect(game.gameId).toBe('g1')
      expect(game.winner).toBe('white')
      expect(String(fetchMock.mock.calls[0][0])).toBe(
        `/api/lobby/lobby/game?token=${encodeURIComponent(useSessionStore().token)}`,
      )

      // The new game's state message drives the switch.
      ws.serverSend(fullState('g2'))
      expect(game.gameId).toBe('g2')
      expect(game.winner).toBeNull()
    })
  })

  it('keeps the session token', () => {
    expect(MockWebSocket.last.url).toContain(`token=${encodeURIComponent(useSessionStore().token)}`)
  })
})
