import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GameSocket, type ConnectionState } from './gameSocket'
import { MockWebSocket } from './__tests__/mockWebSocket'

function stateMsg(extra: Record<string, unknown> = {}) {
  return {
    board: [[{ name: 'King', owner: 'white' }, null], [null, { name: 'King', owner: 'black' }]],
    cooldowns: [[0, 0], [0, 0]],
    game_id: 'g1',
    version: 1,
    ...extra,
  }
}

describe('GameSocket', () => {
  let socket: GameSocket
  let states: ConnectionState[]

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', MockWebSocket)
    MockWebSocket.reset()
    socket = new GameSocket({ baseDelayMs: 500, maxDelayMs: 10_000, stableAfterMs: 5_000 })
    states = []
    socket.on('connection', (s) => states.push(s))
  })

  afterEach(() => {
    socket.disconnect()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('connects with the encoded lobby name and token', () => {
    socket.connect('my lobby.v2', 'tok en')
    expect(MockWebSocket.last.url).toMatch(/\/api\/lobby\/my%20lobby\.v2\/ws\?token=tok%20en$/)
    expect(socket.connection.status).toBe('connecting')
    MockWebSocket.last.serverOpen()
    expect(states.map((s) => s.status)).toEqual(['connecting', 'open'])
  })

  it('does not send (or throw) until the socket is open', () => {
    socket.connect('l', 't')
    expect(socket.send({ type: 'ping', id: '1' })).toBe(false)
    MockWebSocket.last.serverOpen()
    expect(socket.send({ type: 'ping', id: '2' })).toBe(true)
    expect(MockWebSocket.last.sent).toEqual([{ type: 'ping', id: '2' }])
  })

  it('reconnects with capped exponential backoff after a drop', () => {
    socket.connect('l', 't')
    MockWebSocket.last.serverOpen()
    MockWebSocket.last.serverClose(1006)
    expect(socket.connection).toEqual({ status: 'reconnecting', reason: 'Connection lost.' })
    expect(socket.send({ type: 'ping', id: 'x' })).toBe(false)

    const delays = [500, 1000, 2000, 4000, 8000, 10_000, 10_000]
    for (const delay of delays) {
      const before = MockWebSocket.instances.length
      vi.advanceTimersByTime(delay - 1)
      expect(MockWebSocket.instances.length).toBe(before)
      vi.advanceTimersByTime(1)
      expect(MockWebSocket.instances.length).toBe(before + 1)
      MockWebSocket.last.serverClose(1006) // the retry fails too
    }
    expect(socket.connection.status).toBe('reconnecting')

    // A retry that stays open long enough resets the backoff.
    vi.advanceTimersByTime(10_000)
    MockWebSocket.last.serverOpen()
    expect(socket.connection.status).toBe('open')
    vi.advanceTimersByTime(5_000)
    MockWebSocket.last.serverClose(1001, 'Going away')
    expect(socket.connection).toEqual({ status: 'reconnecting', reason: 'Going away' })
    const before = MockWebSocket.instances.length
    vi.advanceTimersByTime(500)
    expect(MockWebSocket.instances.length).toBe(before + 1)
  })

  it('keeps backing off when the server accepts and then closes at once', () => {
    // E.g. the server's handler fails on join and closes with 1011: opening
    // alone must not reset the backoff, or every client retries every 500 ms.
    socket.connect('l', 't')
    MockWebSocket.last.serverOpen()
    MockWebSocket.last.serverClose(1011)
    const delays = [500, 1000, 2000, 4000, 8000, 10_000, 10_000]
    for (const delay of delays) {
      const before = MockWebSocket.instances.length
      vi.advanceTimersByTime(delay - 1)
      expect(MockWebSocket.instances.length).toBe(before)
      vi.advanceTimersByTime(1)
      expect(MockWebSocket.instances.length).toBe(before + 1)
      MockWebSocket.last.serverOpen()
      vi.advanceTimersByTime(100) // open briefly, well under stableAfterMs
      MockWebSocket.last.serverClose(1011)
    }
  })

  it('treats 4000-4999 closes as terminal', () => {
    socket.connect('bad/name', 't')
    MockWebSocket.last.serverClose(4400, 'Invalid lobby name.')
    expect(socket.connection).toEqual({ status: 'closed', reason: 'Invalid lobby name.' })
    vi.advanceTimersByTime(60_000)
    expect(MockWebSocket.instances).toHaveLength(1)
  })

  it('does not reconnect after an intentional disconnect', () => {
    socket.connect('l', 't')
    const ws = MockWebSocket.last
    ws.serverOpen()
    socket.disconnect()
    expect(ws.closedByClient).not.toBeNull()
    expect(socket.connection.status).toBe('idle')
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(60_000)
    expect(MockWebSocket.instances).toHaveLength(1)
  })

  it('cancels a pending reconnect on disconnect', () => {
    socket.connect('l', 't')
    MockWebSocket.last.serverClose(1006)
    expect(socket.connection.reason).toBe("Couldn't connect to the server.")
    socket.disconnect()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(60_000)
    expect(MockWebSocket.instances).toHaveLength(1)
  })

  it('ignores events from a replaced socket', () => {
    socket.connect('a', 't')
    const old = MockWebSocket.last
    socket.connect('b', 't')
    const roles: string[] = []
    socket.on('role', (r) => roles.push(r))
    old.serverSend({ color: 'white' })
    old.serverClose(1006)
    expect(socket.connection.status).toBe('connecting')
    expect(roles).toEqual([])
  })

  it('forceReconnect drops the socket and retries', () => {
    socket.connect('l', 't')
    const ws = MockWebSocket.last
    ws.serverOpen()
    socket.forceReconnect('The server stopped responding.')
    expect(ws.closedByClient).not.toBeNull()
    expect(socket.connection).toEqual({ status: 'reconnecting', reason: 'The server stopped responding.' })
    vi.advanceTimersByTime(500)
    expect(MockWebSocket.instances).toHaveLength(2)
  })

  it('survives malformed messages', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    socket.connect('l', 't')
    MockWebSocket.last.serverOpen()
    const roles: string[] = []
    socket.on('role', (r) => roles.push(r))
    expect(() => MockWebSocket.last.serverSend('{not json')).not.toThrow()
    expect(() => MockWebSocket.last.serverSend('null')).not.toThrow()
    MockWebSocket.last.serverSend({ color: 'black' })
    expect(roles).toEqual(['black'])
    warn.mockRestore()
  })

  describe('messages', () => {
    beforeEach(() => {
      socket.connect('l', 't')
      MockWebSocket.last.serverOpen()
    })

    it('emits promotion pieces before the game id, and parses a draw', () => {
      const order: string[] = []
      socket.on('promotionPieces', (p) => order.push(`promo:${p.join(',')}`))
      socket.on('gameId', (id) => order.push(`game:${id}`))
      socket.on('winner', (w) => order.push(`winner:${w}`))
      MockWebSocket.last.serverSend(stateMsg({ promotion_pieces: ['Queen', 'Rook'], winner: 'draw' }))
      expect(order).toEqual(['promo:Queen,Rook', 'game:g1', 'winner:draw'])
    })

    it('reports no game when a reply follows the join message directly', () => {
      const noGame = vi.fn()
      socket.on('noGame', noGame)
      MockWebSocket.last.serverSend({ color: 'white' })
      MockWebSocket.last.serverSend({ type: 'pong', id: 'p' })
      expect(noGame).toHaveBeenCalledTimes(1)
      MockWebSocket.last.serverSend({ type: 'pong', id: 'q' })
      expect(noGame).toHaveBeenCalledTimes(1)
    })

    it('does not report no game when the state follows the join message', () => {
      const noGame = vi.fn()
      socket.on('noGame', noGame)
      MockWebSocket.last.serverSend({ color: 'white' })
      MockWebSocket.last.serverSend(stateMsg())
      MockWebSocket.last.serverSend({ type: 'pong', id: 'p' })
      expect(noGame).not.toHaveBeenCalled()
    })

    it('passes move rejections through', () => {
      const results: unknown[] = []
      socket.on('moveResult', (r) => results.push(r))
      MockWebSocket.last.serverSend({ type: 'move_result', ok: false, error: 'game_over', client_move_id: 'm1' })
      expect(results).toEqual([{ ok: false, error: 'game_over', client_move_id: 'm1' }])
    })
  })
})
