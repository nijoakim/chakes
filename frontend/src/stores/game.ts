import { defineStore } from 'pinia'
import { ref, shallowRef, computed, watch } from 'vue'
import * as api from '@/services/api'
import { gameSocket, type AllLegalMoves, type ConnectionState, type SquareLegalMoves } from '@/services/gameSocket'
import { RttMonitor } from '@/services/rtt'
import type { Board, Color, Role, Winner } from '@/services/types'
import type { GameSettings, SideFlags } from '@/chakes/types'
import { squareKey, type Square } from '@/chakes/square'
import { decideLeftClick, decideRightClick, type ClickAction, type ClickState } from '@/chakes/input'
import { useCooldownClock } from '@/composables/useCooldownClock'
import { useOptimisticMoves } from '@/composables/useOptimisticMoves'
import { useRecentMoves } from '@/composables/useRecentMoves'
import { useSessionStore } from './session'

const LATENCY_HIDING_KEY = 'chakes_latency_hiding'

const noFlags = (): SideFlags => ({ white: false, black: false })

/** Legal destinations of one source square, valid only for board `version`. */
interface LegalMovesEntry {
  version: number
  moves: ReadonlySet<string>
}

const NO_MOVES: ReadonlySet<string> = new Set()

export const useGameStore = defineStore('game', () => {
  // --- Server-pushed state ---
  const authoritativeBoard = ref<Board>([])
  const maxCooldowns = ref<Record<string, number>>({})
  // The server's promotion options for the current game (full state messages only).
  const promotionPieces = ref<string[]>([])
  // Null until the server's join message arrives.
  const role = ref<Role | null>(null)
  const gameId = ref<string | null>(null)
  const winner = ref<Winner | null>(null)
  const inCheck = ref<SideFlags>(noFlags())
  const inAntiCheck = ref<SideFlags>(noFlags())
  // Version of authoritativeBoard (-1: none yet). Bumped by the server per move.
  const boardVersion = ref(-1)
  // Per-source-square cache. Never blanket-cleared on a board update: an entry
  // is usable only while entry.version === boardVersion, so stale ones simply
  // stop matching and get overwritten by newer replies/pushes.
  // shallowRef: always replaced wholesale, never mutated in place.
  const legalMovesBySrc = shallowRef<Record<string, LegalMovesEntry>>({})
  // Own moves sent without a move_result yet. While awaitingBoard is true, the
  // board we hold may predate our own move, so cached moves for it are not
  // trusted: selecting then requests fresh moves, which the server answers
  // right behind the move (same socket), i.e. for the post-move version.
  // Independent of latency hiding (useOptimisticMoves' pending set).
  const unresolvedMoves = new Set<string>()
  const awaitingBoard = ref(false)

  const isSpectator = computed(() => role.value === 'spectator')
  /** The side this client plays, or null for spectators (and before joining). */
  const playerColor = computed<Color | null>(() =>
    role.value === 'white' || role.value === 'black' ? role.value : null,
  )
  /** Side the board is shown from: spectators watch from white's side. */
  const viewColor = computed<Color>(() => playerColor.value ?? 'white')
  // The lobby host is the player assigned white.
  const isHost = computed(() => role.value === 'white')

  // --- Connection ---
  const connection = ref<ConnectionState>({ status: 'idle', reason: null })

  // --- RTT monitor ---
  const rtt = ref<number | null>(null)
  const rttMonitor = new RttMonitor(gameSocket)

  // --- Derived game-time state ---
  const clock = useCooldownClock()
  const latencyHidingEnabled = ref(localStorage.getItem(LATENCY_HIDING_KEY) === 'true')
  const optimistic = useOptimisticMoves({
    authoritativeBoard, playerColor: viewColor, maxCooldowns, enabled: latencyHidingEnabled,
  })
  const board = optimistic.board
  // Last-move highlights, diffed from authoritative boards (see observe below).
  const recent = useRecentMoves(playerColor)

  // --- UI selection state (lives here so it's cleared in one place) ---
  const selected = ref<Square | null>(null)
  /** Legal moves of `sq` on the current board, or null if not known yet. */
  function knownMovesFor(sq: Square): ReadonlySet<string> | null {
    if (awaitingBoard.value) return null
    const entry = legalMovesBySrc.value[squareKey(sq)]
    return entry && entry.version === boardVersion.value ? entry.moves : null
  }
  /** Targets of the selection; null = selection's moves not known yet. */
  const legalMoves = computed<ReadonlySet<string> | null>(() =>
    selected.value ? knownMovesFor(selected.value) : NO_MOVES,
  )
  const selectedPromotion = ref('Queen')

  // Drop the selection when the selected piece is captured or otherwise gone.
  watch(authoritativeBoard, (b) => {
    if (!selected.value) return
    const [r, c] = selected.value
    const piece = b[r]?.[c]
    if (!piece || piece.owner !== playerColor.value) selected.value = null
  })

  // --- Legal-move cache ---
  // Replies and pushes may arrive before the board message of their version,
  // so accept anything not older than the current board.
  function isFreshFor(id: string, version: number): boolean {
    return id === gameId.value && version >= boardVersion.value
  }

  function storeMoves(cache: Record<string, LegalMovesEntry>, key: string, version: number, moves: ReadonlySet<string>): void {
    const existing = cache[key]
    if (!existing || existing.version <= version) cache[key] = { version, moves }
  }

  function applyAllLegalMoves({ gameId: id, version, moves, winner: w }: AllLegalMoves): void {
    if (id !== gameId.value) return
    if (w !== undefined) winner.value = w // latched server-side, so apply even if stale
    if (!isFreshFor(id, version)) return
    const cache = { ...legalMovesBySrc.value }
    for (const [key, dests] of Object.entries(moves)) storeMoves(cache, key, version, dests)
    legalMovesBySrc.value = cache
  }

  function applySquareLegalMoves({ gameId: id, version, square, moves }: SquareLegalMoves): void {
    if (!isFreshFor(id, version)) return
    const cache = { ...legalMovesBySrc.value }
    storeMoves(cache, squareKey(square), version, moves)
    legalMovesBySrc.value = cache
  }

  /** Ask the server for the selection's moves if they're not known for this board. */
  function requestSelectedMovesIfUnknown(): void {
    const sq = selected.value
    if (!sq || !gameId.value || knownMovesFor(sq) !== null) return
    // Selection is about to be dropped (see watch above) if its piece is gone.
    if (authoritativeBoard.value[sq[0]]?.[sq[1]]?.owner !== playerColor.value) return
    gameSocket.requestLegalMoves(gameId.value, sq)
  }

  /**
   * The connection dropped: moves in flight will never get a move_result, so
   * stop waiting for them and drop their optimistic overlay. The server's
   * rejoin messages (join + full game state) resync the rest.
   */
  function dropInFlight(): void {
    unresolvedMoves.clear()
    awaitingBoard.value = false
    optimistic.reset()
    selected.value = null
  }

  function clearLegalMoves(): void {
    boardVersion.value = -1
    legalMovesBySrc.value = {}
    unresolvedMoves.clear()
    awaitingBoard.value = false
  }

  // --- Promotion options ---
  let incomingPromotionPieces: string[] | null = null

  /** Keep the chosen promotion piece if this game offers it, else take the first. */
  function setPromotionPieces(names: string[]): void {
    promotionPieces.value = names
    if (!names.includes(selectedPromotion.value)) selectedPromotion.value = names[0] ?? ''
  }

  // --- WS subscription lifecycle ---
  let unsubscribers: Array<() => void> = []
  let currentLobby: string | null = null

  function connect(lobbyName: string): void {
    disconnect()
    currentLobby = lobbyName
    // Before our own listeners, so its rtt is current when our 'pong' handler runs.
    rttMonitor.start()
    unsubscribers = [
      gameSocket.on('connection', (state) => {
        const wasOpen = connection.value.status === 'open'
        connection.value = state
        if (state.status === 'open') return
        rtt.value = null
        if (wasOpen) dropInFlight()
      }),
      // Rejoined a lobby whose game is gone (or never was): leave the old one.
      gameSocket.on('noGame', () => { if (gameId.value !== null) resetGameState() }),
      gameSocket.on('board', (b) => { authoritativeBoard.value = b }),
      gameSocket.on('boardVersion', (v) => {
        boardVersion.value = v
        // The server sends move_result before the resulting board on this
        // socket, so with no move unresolved this board includes all our moves.
        if (unresolvedMoves.size === 0) awaitingBoard.value = false
        requestSelectedMovesIfUnknown()
      }),
      gameSocket.on('cooldowns', (c) => clock.applySnapshot(c, rttMonitor.rtt)),
      gameSocket.on('maxCooldowns', (mc) => { maxCooldowns.value = mc }),
      // Arrives before 'gameId' in the same message; applied there (see below).
      gameSocket.on('promotionPieces', (names) => { incomingPromotionPieces = names }),
      gameSocket.on('role', (r) => { role.value = r }),
      gameSocket.on('gameId', (id) => {
        if (id !== gameId.value) {
          winner.value = null
          inCheck.value = noFlags()
          inAntiCheck.value = noFlags()
          selected.value = null
          optimistic.reset()
          clearLegalMoves()
          promotionPieces.value = []
        }
        if (incomingPromotionPieces) setPromotionPieces(incomingPromotionPieces)
        incomingPromotionPieces = null
        gameId.value = id
      }),
      gameSocket.on('winner', (w) => { winner.value = w }),
      gameSocket.on('inCheck', (v) => { inCheck.value = v }),
      gameSocket.on('inAntiCheck', (v) => { inAntiCheck.value = v }),
      gameSocket.on('pong', () => { rtt.value = rttMonitor.rtt }),
      gameSocket.on('legalMoves', applyAllLegalMoves),
      gameSocket.on('squareLegalMoves', applySquareLegalMoves),
      // 'gameId' is emitted right after 'board' for every game-state push, so
      // the board is already current here and the id tells a move from a new game.
      gameSocket.on('gameId', (id) => recent.observe(id, authoritativeBoard.value)),
      gameSocket.on('moveResult', ({ ok, client_move_id }) => {
        if (client_move_id) unresolvedMoves.delete(client_move_id)
        // A rejected move changes no board. Accepted ones wait for their board
        // (boardVersion handler); an earlier accepted move's board has already
        // arrived, since the server sends it before handling our next message.
        if (!ok && unresolvedMoves.size === 0) awaitingBoard.value = false
        if (!ok && client_move_id) optimistic.reject(client_move_id)
      }),
    ]
    gameSocket.connect(lobbyName, useSessionStore().token)
  }

  function disconnect(): void {
    unsubscribers.forEach((u) => u())
    unsubscribers = []
    rttMonitor.stop()
    rtt.value = null
    gameSocket.disconnect()
    connection.value = gameSocket.connection
    currentLobby = null
    role.value = null
    resetGameState()
  }

  function resetGameState(): void {
    authoritativeBoard.value = []
    clock.reset()
    optimistic.reset()
    recent.reset()
    gameId.value = null
    winner.value = null
    inCheck.value = noFlags()
    inAntiCheck.value = noFlags()
    selected.value = null
    clearLegalMoves()
    promotionPieces.value = []
    incomingPromotionPieces = null
  }

  function setLatencyHiding(enabled: boolean): void {
    latencyHidingEnabled.value = enabled
    localStorage.setItem(LATENCY_HIDING_KEY, String(enabled))
  }

  // --- Game actions ---
  /**
   * Ask the server to start a new game (replacing the current one). Local
   * state is left alone: the new game's state message (new game id) switches
   * over, so the current game stays on screen until then, and stays intact if
   * the request fails (it rejects with the ApiError / network error).
   */
  async function startNewGame(settings: GameSettings): Promise<void> {
    if (!currentLobby) throw new Error('Not in a lobby.')
    await api.createGame(currentLobby, useSessionStore().token, settings)
  }

  function isOnCooldown(sq: Square): boolean {
    return clock.isOnCooldown(sq) || optimistic.isPendingCooldown(sq)
  }

  function deselect(): void {
    selected.value = null
  }

  function attemptMove(from: Square, to: Square): void {
    if (!currentLobby || !gameId.value || !playerColor.value) return
    deselect()
    const clientMoveId = crypto.randomUUID()
    const sent = gameSocket.sendMove({
      gameId: gameId.value,
      src: from,
      dst: to,
      promotion: selectedPromotion.value,
      clientMoveId,
    })
    // Not queued: a move made while disconnected is dropped, visibly.
    if (!sent) {
      optimistic.flashRejected(from, to)
      return
    }
    unresolvedMoves.add(clientMoveId)
    awaitingBoard.value = true
    optimistic.track(clientMoveId, from, to)
  }

  function clickState(square: Square): ClickState {
    return {
      active: gameId.value !== null && winner.value === null,
      square,
      piece: board.value[square[0]]?.[square[1]] ?? null,
      selected: selected.value,
      legalTargets: legalMoves.value,
      playerColor: playerColor.value,
      selectable: !isOnCooldown(square) && !optimistic.isPending(square),
    }
  }

  function apply(action: ClickAction): void {
    switch (action.kind) {
      case 'select':
        if (currentLobby && gameId.value && playerColor.value) {
          selected.value = action.square
          requestSelectedMovesIfUnknown()
        }
        return
      case 'deselect':
        deselect()
        return
      case 'move':
        attemptMove(action.from, action.to)
        return
    }
  }

  function handleSquareClick(square: Square): void {
    apply(decideLeftClick(clickState(square)))
  }

  function handleSquareRightClick(square: Square): void {
    apply(decideRightClick(clickState(square)))
  }

  return {
    // state
    board, cooldownGrid: clock.grid, maxCooldowns, promotionPieces,
    role, playerColor, viewColor, isSpectator, isHost, connection,
    gameId, winner, inCheck, inAntiCheck,
    selected, legalMoves, selectedPromotion, rtt,
    latencyHidingEnabled, rejectedSquares: optimistic.rejectedSquares,
    recentMoves: recent.recentMoves,
    // actions
    connect, disconnect, resetGameState, startNewGame,
    setLatencyHiding,
    deselect, handleSquareClick, handleSquareRightClick,
  }
})
