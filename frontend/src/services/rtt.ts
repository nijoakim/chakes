import type { GameSocket } from './gameSocket'

export interface RttOptions {
  intervalMs: number
  /** Smoothing factor of the exponential moving average. */
  alpha: number
  /**
   * A ping unanswered this long means the connection is dead even though no
   * close event arrived (half-open TCP); the socket is then made to reconnect.
   */
  staleAfterMs: number
}

const DEFAULTS: RttOptions = { intervalMs: 3000, alpha: 0.2, staleAfterMs: 10_000 }

/**
 * Measures round-trip time with ping/pong while the socket is open. Samples
 * and unanswered pings are dropped whenever the connection goes down, so
 * `rtt` is null until the first pong of each connection.
 */
export class RttMonitor {
  rtt: number | null = null

  private socket: GameSocket
  private opts: RttOptions
  private pending = new Map<string, number>()
  private timer: ReturnType<typeof setInterval> | null = null
  private unsubscribers: Array<() => void> = []

  constructor(socket: GameSocket, opts: Partial<RttOptions> = {}) {
    this.socket = socket
    this.opts = { ...DEFAULTS, ...opts }
  }

  /** Unanswered pings (for tests and diagnostics). */
  get pendingCount(): number {
    return this.pending.size
  }

  start(): void {
    if (this.timer !== null) return
    this.unsubscribers = [
      this.socket.on('pong', ({ id }) => {
        const sent = this.pending.get(id)
        if (sent === undefined) return
        this.pending.delete(id)
        const sample = performance.now() - sent
        this.rtt = this.rtt === null ? sample : this.opts.alpha * sample + (1 - this.opts.alpha) * this.rtt
      }),
      this.socket.on('connection', ({ status }) => {
        this.reset()
        // Measure right away; the reply also tells the socket the join is complete.
        if (status === 'open') this.ping()
      }),
    ]
    this.timer = setInterval(() => this.tick(), this.opts.intervalMs)
    if (this.socket.isOpen) this.ping()
  }

  stop(): void {
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null }
    this.unsubscribers.forEach((u) => u())
    this.unsubscribers = []
    this.reset()
  }

  private reset(): void {
    this.pending.clear()
    this.rtt = null
  }

  private tick(): void {
    const now = performance.now()
    for (const sent of this.pending.values()) {
      if (now - sent > this.opts.staleAfterMs) {
        this.reset()
        this.socket.forceReconnect('The server stopped responding.')
        return
      }
    }
    this.ping()
  }

  private ping(): void {
    const id = crypto.randomUUID()
    if (this.socket.send({ type: 'ping', id })) this.pending.set(id, performance.now())
  }
}
