import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useGameStore } from './game'
import { MockWebSocket } from '@/services/__tests__/mockWebSocket'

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
    vi.stubGlobal('WebSocket', MockWebSocket)
    MockWebSocket.reset()
    setActivePinia(createPinia())
    game = useGameStore()
    game.connect('lobby')
  })

  afterEach(() => {
    game.disconnect()
    vi.unstubAllGlobals()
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
})
