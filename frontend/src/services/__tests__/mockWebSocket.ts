// Test double for the browser WebSocket: install with
// vi.stubGlobal('WebSocket', MockWebSocket) and drive the server side by hand.

type Handler = ((ev: never) => void) | null

export class MockWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: MockWebSocket[] = []

  static reset(): void {
    MockWebSocket.instances = []
  }

  static get last(): MockWebSocket {
    const ws = MockWebSocket.instances.at(-1)
    if (!ws) throw new Error('no WebSocket was created')
    return ws
  }

  readonly url: string
  readyState = MockWebSocket.CONNECTING
  /** Parsed messages the client sent. */
  sent: Array<Record<string, unknown>> = []
  closedByClient: { code?: number } | null = null
  onopen: Handler = null
  onmessage: Handler = null
  onerror: Handler = null
  onclose: Handler = null

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }

  send(data: string): void {
    // Like the real thing: sending while CONNECTING throws InvalidStateError.
    if (this.readyState !== MockWebSocket.OPEN) throw new DOMException('Still in CONNECTING state.', 'InvalidStateError')
    this.sent.push(JSON.parse(data) as Record<string, unknown>)
  }

  close(code?: number): void {
    if (this.readyState >= MockWebSocket.CLOSING) return
    this.closedByClient = { code }
    this.readyState = MockWebSocket.CLOSED
    // Fire close as a real socket eventually would; clients must not react to it
    // as an unexpected drop.
    this.call('onclose', { code: code ?? 1005, reason: '', wasClean: true })
  }

  // --- server side ---

  serverOpen(): void {
    this.readyState = MockWebSocket.OPEN
    this.call('onopen', {})
  }

  serverSend(msg: unknown): void {
    this.call('onmessage', { data: typeof msg === 'string' ? msg : JSON.stringify(msg) })
  }

  serverClose(code = 1006, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED
    this.call('onerror', {})
    this.call('onclose', { code, reason, wasClean: false })
  }

  sentOfType(type: string): Array<Record<string, unknown>> {
    return this.sent.filter((m) => m.type === type)
  }

  private call(name: 'onopen' | 'onmessage' | 'onerror' | 'onclose', ev: object): void {
    const h = this[name] as ((ev: object) => void) | null
    h?.(ev)
  }
}
