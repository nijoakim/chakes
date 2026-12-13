import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GameSocket } from './gameSocket'
import { RttMonitor } from './rtt'
import { MockWebSocket } from './__tests__/mockWebSocket'

describe('RttMonitor', () => {
  let socket: GameSocket
  let monitor: RttMonitor

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', MockWebSocket)
    MockWebSocket.reset()
    socket = new GameSocket()
    monitor = new RttMonitor(socket, { intervalMs: 1000, staleAfterMs: 5000 })
    monitor.start()
    socket.connect('l', 't')
  })

  afterEach(() => {
    monitor.stop()
    socket.disconnect()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function answerPings(ws: MockWebSocket) {
    for (const { id } of ws.sentOfType('ping')) ws.serverSend({ type: 'pong', id })
    ws.sent = []
  }

  it('does not queue pings while the socket is not open', () => {
    vi.advanceTimersByTime(10_000)
    expect(monitor.pendingCount).toBe(0)
  })

  it('pings on open and measures the reply', () => {
    MockWebSocket.last.serverOpen()
    expect(MockWebSocket.last.sentOfType('ping')).toHaveLength(1)
    vi.advanceTimersByTime(40)
    answerPings(MockWebSocket.last)
    expect(monitor.rtt).toBeGreaterThanOrEqual(40)
    expect(monitor.pendingCount).toBe(0)
  })

  it('clears rtt and pending pings when the connection drops', () => {
    MockWebSocket.last.serverOpen()
    answerPings(MockWebSocket.last)
    vi.advanceTimersByTime(1000)
    expect(monitor.pendingCount).toBe(1)
    MockWebSocket.last.serverClose(1006)
    expect(monitor.rtt).toBeNull()
    expect(monitor.pendingCount).toBe(0)
  })

  it('forces a reconnect when pings go unanswered', () => {
    MockWebSocket.last.serverOpen()
    vi.advanceTimersByTime(6000)
    expect(socket.connection.status).toBe('reconnecting')
    expect(monitor.pendingCount).toBe(0)
  })
})
