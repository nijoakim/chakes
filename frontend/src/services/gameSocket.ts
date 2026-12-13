import type { Board, Cooldowns, Role, Winner } from './types'
import type { SideFlags } from '@/chakes/types'
import { fromWire, fromWireKey, fromWireTuple, squareKey, toWire, type Square } from '@/chakes/square'

/**
 * - idle: not connected and not trying (before connect / after disconnect()).
 * - connecting: first attempt for this lobby in progress.
 * - open: connected.
 * - reconnecting: the connection dropped (or never opened); retrying with backoff.
 * - closed: the server refused us for good (close code 4000-4999); not retrying.
 */
export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface ConnectionState {
  status: ConnectionStatus
  /** Why we are not connected ('reconnecting' / 'closed'), else null. */
  reason: string | null
}

export interface GameSocketEvents {
  connection: ConnectionState
  /**
   * The lobby has no game: the first reply after the join message was not a
   * game state (the server sends join, then the game state if one exists).
   */
  noGame: undefined
  board: Board
  cooldowns: Cooldowns
  maxCooldowns: Record<string, number>
  /** The server's ordered promotion options for the game in this state message. */
  promotionPieces: string[]
  role: Role
  gameId: string
  winner: Winner | null
  /** Version of the board just emitted; emitted last for a game-state message. */
  boardVersion: number
  pong: { id: string }
  /** All pieces' legal moves for board `version` (bundled with game state, or pushed after a move). */
  legalMoves: AllLegalMoves
  /** Reply to requestLegalMoves(): one square's legal moves for board `version`. */
  squareLegalMoves: SquareLegalMoves
  /** error: e.g. not_your_piece, illegal_move, game_not_found, game_over, invalid_promotion, engine_error. */
  moveResult: { ok: boolean; error?: string; client_move_id?: string | null }
  inCheck: SideFlags
  inAntiCheck: SideFlags
}

export interface AllLegalMoves {
  gameId: string
  version: number
  /** Keyed by squareKey of the source square; values are squareKeys of destinations. */
  moves: Record<string, Set<string>>
  /** Only on the background push: present once a winner is decided (see handlePush). */
  winner?: Winner | null
}

export interface SquareLegalMoves {
  gameId: string
  version: number
  square: Square
  /** squareKeys of destinations. */
  moves: Set<string>
}

export interface OutgoingMove {
  gameId: string
  src: Square
  dst: Square
  promotion: string
  clientMoveId: string
}

type Listener<E extends keyof GameSocketEvents> = (payload: GameSocketEvents[E]) => void

// The backend sends two families of messages:
//  - typed replies: {type: 'pong' | 'move_result' | 'legal_moves' | 'error', ...}
//  - untyped pushes, told apart by their fields (None-valued fields are omitted):
//      lobby joined:   {color: 'white' | 'black' | 'spectator'}
//      game state:     {board, cooldowns, game_id, version, white_in_check, ...,
//                       max_cooldowns?, piece_names?, promotion_pieces?,
//                       winner?, legal_moves?}
//      all legal moves: {legal_moves, game_id, version, winner?}  (pushed after a move)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Incoming = Record<string, any>

export interface ReconnectOptions {
  /** Delay before the first retry; doubles per failed attempt. */
  baseDelayMs: number
  maxDelayMs: number
  /**
   * How long a connection must stay open before the backoff resets. Merely
   * opening is not enough: the server accepts first and may then close at
   * once (e.g. 1011 when the handler fails), and resetting on open would
   * make every client retry at baseDelayMs forever.
   */
  stableAfterMs: number
}

const DEFAULT_RECONNECT: ReconnectOptions = { baseDelayMs: 500, maxDelayMs: 10_000, stableAfterMs: 5_000 }

/** Close codes the server uses for permanent refusals (e.g. 4400: invalid lobby name). */
export function isTerminalCloseCode(code: number): boolean {
  return code >= 4000 && code <= 4999
}

export class GameSocket {
  private ws: WebSocket | null = null
  private listeners: { [E in keyof GameSocketEvents]?: Set<Listener<E>> } = {}
  private url: string | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  /** Resets failedAttempts once the current connection has stayed open long enough. */
  private stableTimer: ReturnType<typeof setTimeout> | null = null
  private failedAttempts = 0
  private state: ConnectionState = { status: 'idle', reason: null }
  /** The join message arrived and no game state has followed it yet. */
  private joinPending = false
  private readonly reconnect: ReconnectOptions

  constructor(reconnect: Partial<ReconnectOptions> = {}) {
    this.reconnect = { ...DEFAULT_RECONNECT, ...reconnect }
  }

  get connection(): ConnectionState {
    return this.state
  }

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  /** Join a lobby. Reconnects automatically until disconnect() or a terminal close. */
  connect(lobbyName: string, token: string): void {
    this.disconnect()
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    this.url = `${protocol}//${location.host}/api/lobby/${encodeURIComponent(lobbyName)}/ws?token=${encodeURIComponent(token)}`
    this.setState({ status: 'connecting', reason: null })
    this.open()
  }

  /** Leave the lobby: close the socket and stop reconnecting. */
  disconnect(): void {
    this.url = null
    this.clearReconnectTimer()
    this.clearStableTimer()
    this.failedAttempts = 0
    this.closeSocket()
    this.setState({ status: 'idle', reason: null })
  }

  /**
   * Drop the current connection and reconnect, e.g. when it has stopped
   * answering (a half-open TCP connection never fires `close` by itself).
   */
  forceReconnect(reason: string): void {
    if (this.url === null || this.ws === null) return
    this.closeSocket()
    this.scheduleReconnect(reason)
  }

  /** Send if the socket is open. Returns false (sending nothing) otherwise. */
  send(msg: object): boolean {
    if (!this.ws || !this.isOpen) return false
    try {
      this.ws.send(JSON.stringify(msg))
      return true
    } catch {
      return false
    }
  }

  /** Returns false if the move could not be sent (not connected). */
  sendMove(m: OutgoingMove): boolean {
    return this.send({
      type: 'move',
      game_id: m.gameId,
      src: toWire(m.src),
      dst: toWire(m.dst),
      promotion: m.promotion,
      client_move_id: m.clientMoveId,
    })
  }

  requestLegalMoves(gameId: string, square: Square): boolean {
    return this.send({ type: 'legal_moves', game_id: gameId, pos: toWire(square) })
  }

  on<E extends keyof GameSocketEvents>(event: E, listener: Listener<E>): () => void {
    if (!this.listeners[event]) {
      this.listeners[event] = new Set() as never
    }
    const set = this.listeners[event] as Set<Listener<E>>
    set.add(listener)
    return () => set.delete(listener)
  }

  private emit<E extends keyof GameSocketEvents>(event: E, payload: GameSocketEvents[E]): void {
    const set = this.listeners[event] as Set<Listener<E>> | undefined
    set?.forEach((l) => l(payload))
  }

  private setState(next: ConnectionState): void {
    if (next.status === this.state.status && next.reason === this.state.reason) return
    this.state = next
    this.emit('connection', next)
  }

  private open(): void {
    if (this.url === null) return
    const ws = new WebSocket(this.url)
    this.ws = ws
    this.joinPending = false
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.clearStableTimer()
      this.stableTimer = setTimeout(() => {
        this.stableTimer = null
        if (this.ws === ws) this.failedAttempts = 0
      }, this.reconnect.stableAfterMs)
      this.setState({ status: 'open', reason: null })
    }
    ws.onmessage = (e) => {
      if (this.ws === ws) this.handleMessage(e)
    }
    // An error is always followed by a close event, handled there.
    ws.onerror = () => {}
    ws.onclose = (e) => {
      if (this.ws !== ws) return
      this.clearStableTimer()
      this.ws = null
      this.handleClose(e, this.state.status === 'open')
    }
  }

  private handleClose(e: CloseEvent, wasOpen: boolean): void {
    if (this.url === null) return
    if (isTerminalCloseCode(e.code)) {
      this.url = null
      this.setState({ status: 'closed', reason: e.reason || `The server closed the connection (code ${e.code}).` })
      return
    }
    this.scheduleReconnect(e.reason || (wasOpen ? 'Connection lost.' : "Couldn't connect to the server."))
  }

  private scheduleReconnect(reason: string): void {
    this.clearReconnectTimer()
    const { baseDelayMs, maxDelayMs } = this.reconnect
    const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** this.failedAttempts)
    this.failedAttempts++
    this.setState({ status: 'reconnecting', reason })
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.open()
    }, delay)
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
  }

  private clearStableTimer(): void {
    if (this.stableTimer !== null) clearTimeout(this.stableTimer)
    this.stableTimer = null
  }

  /** Close the current socket without it triggering a reconnect. */
  private closeSocket(): void {
    const ws = this.ws
    this.ws = null
    this.joinPending = false
    this.clearStableTimer()
    if (!ws) return
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null
    try {
      ws.close(1000)
    } catch {
      // already closing
    }
  }

  private handleMessage(e: MessageEvent): void {
    if (!e.data) return
    let data: Incoming
    try {
      data = JSON.parse(e.data) as Incoming
    } catch {
      console.warn('Ignoring malformed WebSocket message:', e.data)
      return
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    // The server answers our first request only after sending the join message
    // and, if the lobby has a game, its state; a typed reply in between means
    // there is no game (e.g. we rejoined after the lobby's game was gone).
    if (this.joinPending && typeof data.type === 'string') {
      this.joinPending = false
      this.emit('noGame', undefined)
    }
    switch (data.type) {
      case 'pong':
        this.emit('pong', { id: data.id })
        return
      case 'move_result':
        this.emit('moveResult', { ok: data.ok, error: data.error, client_move_id: data.client_move_id })
        return
      case 'legal_moves':
        // Error replies (e.g. game_not_found) carry no moves; nothing to do.
        if (Array.isArray(data.moves)) {
          this.emit('squareLegalMoves', {
            gameId: data.game_id,
            version: data.version,
            square: fromWire(data.pos),
            moves: parseDests(data.moves),
          })
        }
        return
      case 'error':
        return
      case undefined:
        this.handlePush(data)
        return
    }
  }

  private handlePush(data: Incoming): void {
    if ('color' in data) {
      this.joinPending = true
      this.emit('role', parseRole(data.color))
    }
    const isState = 'board' in data
    if (isState) this.joinPending = false
    if (isState) this.handleGameState(data)
    if ('legal_moves' in data) {
      const all: AllLegalMoves = {
        gameId: data.game_id,
        version: data.version,
        moves: parseLegalMoves(data.legal_moves),
      }
      // A game-state message already emitted its winner; the move push carries
      // it separately (omitted until decided, like in game state).
      if (!isState && 'winner' in data) all.winner = parseWinner(data.winner)
      this.emit('legalMoves', all)
    }
    // Last, so listeners see the complete state (incl. bundled legal moves).
    if (isState) this.emit('boardVersion', data.version)
  }

  // Emission order matters to listeners: 'gameId' resets per-game state, so it
  // runs before 'winner' and before the legal moves / version emitted after.
  // Per-game metadata (max cooldowns, promotion pieces) comes *before* 'gameId';
  // listeners that reset per game must hold it until the id is known.
  private handleGameState(data: Incoming): void {
    this.emit('board', data.board)
    this.emit('cooldowns', data.cooldowns)
    if ('max_cooldowns' in data) this.emit('maxCooldowns', data.max_cooldowns)
    if (Array.isArray(data.promotion_pieces)) this.emit('promotionPieces', data.promotion_pieces.map(String))
    this.emit('gameId', data.game_id)
    // `winner` is omitted until decided; present means the game is over.
    if ('winner' in data) this.emit('winner', parseWinner(data.winner))
    this.emit('inCheck', { white: data.white_in_check ?? false, black: data.black_in_check ?? false })
    this.emit('inAntiCheck', { white: data.white_in_anti_check ?? false, black: data.black_in_anti_check ?? false })
  }
}

function parseRole(wire: unknown): Role {
  return wire === 'white' || wire === 'black' ? wire : 'spectator'
}

function parseWinner(wire: unknown): Winner | null {
  return wire === 'white' || wire === 'black' || wire === 'draw' ? wire : null
}

function parseDests(wire: number[][]): Set<string> {
  return new Set(wire.map((d) => squareKey(fromWireTuple(d))))
}

function parseLegalMoves(wire: Record<string, number[][]>): Record<string, Set<string>> {
  const out: Record<string, Set<string>> = {}
  for (const [src, dests] of Object.entries(wire)) {
    out[squareKey(fromWireKey(src))] = parseDests(dests)
  }
  return out
}

export const gameSocket = new GameSocket()
