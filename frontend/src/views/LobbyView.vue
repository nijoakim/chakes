<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useCatalogStore } from '@/stores/catalog'
import { useGameStore } from '@/stores/game'
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { useKeyboardShortcuts } from '@/composables/useKeyboardShortcuts'
import { ApiError, describeError, listLobbies } from '@/services/api'
import type { GameSettings } from '@/chakes/types'
import ChakesBoard from '@/components/chakes/ChakesBoard.vue'
import GameResult from '@/components/chakes/GameResult.vue'
import PromotionBar from '@/components/chakes/PromotionBar.vue'
import StatusBanner from '@/components/chakes/StatusBanner.vue'
import GameSetup from '@/components/lobby/GameSetup.vue'
import VariantEditor from '@/components/editor/VariantEditor.vue'
import LatencyToggle from '@/components/lobby/LatencyToggle.vue'
import OpponentStatus from '@/components/lobby/OpponentStatus.vue'
import RttBadge from '@/components/lobby/RttBadge.vue'
import WaitingRoom from '@/components/lobby/WaitingRoom.vue'

const props = defineProps<{ name: string }>()

const game = useGameStore()
const catalog = useCatalogStore()
const {
  board, cooldownGrid, maxCooldowns, promotionPieces, role, playerColor, viewColor, isSpectator, isHost, gameId, winner,
  selected, legalMoves, selectedPromotion, rtt, inCheck, inAntiCheck, rejectedSquares,
  latencyHidingEnabled, connection,
} = storeToRefs(game)

const latencyHiding = computed({
  get: () => latencyHidingEnabled.value,
  set: (v: boolean) => game.setLatencyHiding(v),
})

/** Host only: the (mock) variant editor replaces the setup while open. */
const editorOpen = ref(false)

/** Host's setup screen: whether the opponent has joined (null while unknown). */
const opponentJoined = ref<boolean | null>(null)

const lastSettings = shallowRef<GameSettings | undefined>(undefined)
const router = useRouter()
// Encoded by the router itself, so the link round-trips to the same `name` param.
const lobbyUrl = computed(() => new URL(router.resolve({ name: 'lobby', params: { name: props.name } }).href, window.location.origin).href)

onMounted(async () => {
  game.connect(props.name)
  await catalog.load() // never rejects; failures are shown by the variant picker
})

onUnmounted(() => {
  game.disconnect()
})

useKeyboardShortcuts({ Escape: () => game.deselect() })

// --- Starting games (host actions) ---
/** A start, rematch or settings lookup is in flight; further requests are ignored. */
const starting = ref(false)
const startError = ref('')

/** Run one host action at a time, clearing the previous error first. */
async function hostAction(action: () => Promise<void>): Promise<void> {
  if (starting.value) return
  starting.value = true
  startError.value = ''
  try {
    await action()
  } finally {
    starting.value = false
  }
}

/** Start a game. The server's state message for it switches the view over. */
async function startGame(settings: GameSettings): Promise<void> {
  lastSettings.value = settings
  try {
    await game.startNewGame(settings)
  } catch (e) {
    // 409: a game is already in progress, typically because the opponent
    // started the next one first. Its state message switches the view over,
    // so this is not an error worth showing.
    if (e instanceof ApiError && e.status === 409) return
    startError.value = `Couldn't start the game: ${describeError(e)}`
  }
}

// A new game supersedes any error from an earlier attempt to start one.
watch(gameId, (id) => { if (id) startError.value = '' })

function onStartGame(settings: GameSettings) {
  return hostAction(() => startGame(settings))
}

// Navigating from one lobby straight to another (e.g. browser history) reuses
// this component: switch lobbies rather than staying connected to the old one.
watch(() => props.name, (name) => {
  lastSettings.value = undefined
  startError.value = ''
  game.connect(name)
})

/**
 * The settings of the game just played. Known locally if this page started it;
 * otherwise (e.g. the host reloaded) read back from the lobby list.
 */
async function currentSettings(): Promise<GameSettings | undefined> {
  if (lastSettings.value) return lastSettings.value
  const data = await listLobbies()
  const s = data.lobbies.find((l) => l.name === props.name)?.settings
  if (!s) return undefined
  lastSettings.value = {
    gameType: s.game_type_id,
    cooldowns: Object.fromEntries(s.pieces.map((p) => [p.name, p.cooldown])),
    upsideDown: s.upside_down,
  }
  return lastSettings.value
}

function onRematch() {
  return hostAction(async () => {
    let settings: GameSettings | undefined
    try {
      settings = await currentSettings()
    } catch (e) {
      startError.value = `Couldn't read the last game settings: ${describeError(e)}`
      return
    }
    if (!settings) {
      startError.value = 'Could not read the last game settings — choose them again.'
      game.resetGameState()
      return
    }
    await startGame(settings)
  })
}

// Local only: returns the host to the setup screen; the server game is not ended
// until the host starts a new one.
function onChangeSettings() {
  return hostAction(async () => {
    try {
      await currentSettings()
    } catch {
      // Fall back to the setup screen's defaults.
    }
    game.resetGameState()
  })
}

// --- Connection ---
const connectionNotice = computed(() => {
  const { status, reason } = connection.value
  if (status === 'reconnecting') return `Reconnecting…${reason ? ` (${reason})` : ''}`
  if (status === 'closed') return `Disconnected: ${reason ?? 'the server closed the connection.'}`
  return ''
})

// --- Header ---
const ROLE_LABELS = { white: 'You are White', black: 'You are Black', spectator: 'Spectating' } as const
const roleLabel = computed(() => (role.value ? ROLE_LABELS[role.value] : ''))
/** The host's setup screen, whose players section shows the role and the link. */
const hostSetup = computed(() => isHost.value && !gameId.value)

const { copied, copy } = useCopyToClipboard()
</script>

<template>
  <div
    class="lobby-view"
    :class="{ 'in-game': gameId, 'host-setup': hostSetup }"
  >
    <header class="lobby-bar">
      <div class="room-name">
        <RouterLink
          to="/"
          class="home-link"
          aria-label="Back to lobby list"
          title="Back to lobby list"
        >
          &larr;
        </RouterLink>
        <h1 class="lobby-title">
          <span class="eyebrow">Lobby</span>
          <span class="lobby-name">{{ name }}</span>
        </h1>
        <!-- The host's setup screen has its own players and invite section. -->
        <button
          v-if="!hostSetup"
          class="copy-btn"
          :class="{ copied }"
          aria-label="Copy lobby link"
          title="Copy lobby link"
          @click="copy(lobbyUrl)"
        >
          {{ copied ? 'Copied' : 'Copy link' }}
        </button>
        <span
          class="visually-hidden"
          aria-live="polite"
        >{{ copied ? 'Lobby link copied' : '' }}</span>
      </div>
      <span
        v-if="roleLabel && !hostSetup"
        class="role-badge"
        :class="role"
      >
        {{ roleLabel }}
      </span>
      <div class="info-bar">
        <LatencyToggle v-model="latencyHiding" />
        <RttBadge :rtt="rtt" />
      </div>
      <p
        v-if="connectionNotice"
        class="conn-notice"
        :class="connection.status"
        role="status"
      >
        <span
          class="conn-dot"
          aria-hidden="true"
        />
        {{ connectionNotice }}
        <button
          v-if="connection.status === 'closed'"
          type="button"
          class="retry-btn"
          @click="game.connect(name)"
        >
          Retry
        </button>
      </p>
    </header>

    <!-- Pre-game -->
    <main
      v-if="!gameId"
      class="pregame"
    >
      <template v-if="isHost">
        <OpponentStatus
          v-model:joined="opponentJoined"
          :lobby-name="name"
          :url="lobbyUrl"
        />
        <p
          v-if="startError"
          class="host-error"
          role="alert"
        >
          {{ startError }}
        </p>
        <!-- v-show keeps the setup's choices while the editor is open. -->
        <GameSetup
          v-show="!editorOpen"
          :initial-settings="lastSettings"
          :busy="starting"
          :opponent-joined="opponentJoined"
          @start="onStartGame"
          @open-editor="editorOpen = true"
        />
        <VariantEditor
          v-if="editorOpen"
          @close="editorOpen = false"
        />
      </template>
      <WaitingRoom
        v-else-if="role"
        :role="role"
        :url="lobbyUrl"
      />
      <p
        v-else-if="connection.status !== 'closed'"
        class="connecting"
        role="status"
      >
        Joining lobby&hellip;
      </p>
    </main>

    <!-- In game / game over. On wide screens these three sit in one grid row:
         an empty gutter, the board (centred on the page), and the side panel. -->
    <div
      v-if="gameId"
      class="gutter"
      aria-hidden="true"
    />
    <ChakesBoard
      v-if="gameId"
      :board="board"
      :cooldowns="cooldownGrid"
      :max-cooldowns="maxCooldowns"
      :viewer="viewColor"
      :selected="selected"
      :legal-moves="legalMoves"
      :rejected-squares="rejectedSquares"
      :recent-moves="game.recentMoves"
      :in-check="inCheck"
      :in-anti-check="inAntiCheck"
      :game-id="gameId"
      @square-click="game.handleSquareClick"
      @square-right-click="game.handleSquareRightClick"
    />
    <aside
      v-if="gameId"
      class="side-panel"
    >
      <GameResult
        v-if="winner"
        :winner="winner"
        :player-color="playerColor"
        :is-host="isHost"
        :in-check="inCheck"
        :in-anti-check="inAntiCheck"
        :busy="starting"
        :error="startError"
        @rematch="onRematch"
        @change-settings="onChangeSettings"
      />
      <template v-else>
        <!-- Spectators get no check warnings (they have no side). -->
        <StatusBanner
          v-if="!isSpectator"
          :in-game="true"
          :player-color="viewColor"
          :in-check="inCheck"
          :in-anti-check="inAntiCheck"
        />
        <PromotionBar
          v-if="playerColor && promotionPieces.length"
          :piece-names="promotionPieces"
          :selected="selectedPromotion"
          :player-color="playerColor"
          @select="(n: string) => (selectedPromotion = n)"
        />
        <p
          v-if="isSpectator"
          class="spectator-note"
        >
          Watching live from White's side.
        </p>
      </template>
    </aside>
  </div>
</template>

<style scoped>
.lobby-view {
  flex-grow: 1;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding: 8px 16px 16px;
  gap: 12px;
}

/* ---- Header bar -------------------------------------------------------- */
.lobby-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-height: 32px;
  align-self: stretch;
}
/* Before the game the header lines up with the content below it. */
.lobby-view:not(.in-game) > .lobby-bar {
  width: min(1140px, 100%);
  align-self: center;
}
.room-name {
  font-size: 14px;
  color: var(--text);
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}
.lobby-title {
  min-width: 0;
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 22px;
  line-height: 1.2;
  letter-spacing: -0.3px;
  white-space: nowrap;
}
.eyebrow {
  flex: none;
  font-family: var(--sans);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text);
}
.lobby-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* In game, and on phones, the board and the setup get the room. */
.in-game .lobby-title {
  font-size: 16px;
  letter-spacing: 0;
}
@media (max-width: 860px) {
  .lobby-title {
    font-size: 18px;
  }
}
.home-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius);
  color: var(--text);
  text-decoration: none;
  border: 1px solid transparent;
}
.home-link:hover {
  color: var(--text-h);
  border-color: var(--border);
  background: var(--surface-hover);
}
.home-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.copy-btn {
  min-width: 6.5em;
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  border-radius: 4px;
  background: none;
  border-color: var(--border);
  color: var(--text);
}
.copy-btn:hover,
.copy-btn.copied {
  border-color: var(--accent-border);
  color: var(--text-h);
}
.role-badge {
  padding: 2px 8px;
  font-size: 12px;
  line-height: 1.4;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  color: var(--text-h);
}
.role-badge.spectator {
  color: var(--text);
  font-style: italic;
}
.info-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}
.conn-notice {
  flex-basis: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 6px 12px;
  font-size: 14px;
  border: 1px solid var(--status-anti-border);
  border-radius: var(--radius);
  background: var(--status-anti-bg);
  color: var(--status-anti-fg);
}
.conn-notice.closed {
  border-color: var(--status-check-border);
  background: var(--status-check-bg);
  color: var(--status-check-fg);
}
.conn-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: currentColor;
  animation: pulse 1.2s ease-in-out infinite alternate;
}
.conn-notice.closed .conn-dot {
  animation: none;
}
.retry-btn {
  margin-left: auto;
  padding: 2px 10px;
  font-size: 13px;
}
@keyframes pulse {
  from { opacity: 0.35; }
  to   { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .conn-dot { animation: none; }
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* ---- Pre-game ---------------------------------------------------------- */
.pregame {
  flex-grow: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}
.pregame > :deep(.waiting-room) {
  margin-top: max(16px, 10vh);
}
.connecting {
  margin-top: 20vh;
  color: var(--text);
}
/* Sticky so it stays in view wherever the host scrolled to the Start button. */
.host-error {
  position: sticky;
  top: 8px;
  z-index: 3;
  margin: 0;
  padding: 6px 12px;
  font-size: 14px;
  color: var(--status-check-fg);
  background: var(--status-check-bg);
  border: 1px solid var(--status-check-border);
  border-radius: var(--radius);
}

/* ---- In game ----------------------------------------------------------- */
/* Narrow: board on top, controls in a column underneath. The board fills
   the width, and at most the height left under the header bar (see
   chakes/boardSize.ts). */
.lobby-view.in-game {
  align-items: center;
  --board-avail-w: 100vw - 44px;
  --board-avail-h: 100dvh - 84px;
}
.gutter {
  display: none;
}
.side-panel {
  width: min(400px, 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.side-panel > :deep(.status-banner) {
  align-self: stretch;
}
.spectator-note {
  font-size: 14px;
  color: var(--text);
}

/* Wide: board centred on the page, controls in the right-hand gutter. */
@media (min-width: 960px) {
  /* The board stays centred while the page has room for that; on narrower
     screens it moves left rather than shrinking, the side panel keeping its
     280px. The width budget is the page padding, the panel, two column gaps
     and a scrollbar. */
  .lobby-view.in-game {
    --board-avail-w: 100vw - 380px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(280px, 1fr);
    grid-template-rows: auto 1fr;
    align-items: center;
    column-gap: 24px;
  }
  .lobby-view.in-game > .lobby-bar {
    grid-column: 1 / -1;
    align-self: start;
  }
  .gutter {
    display: block;
  }
  .side-panel {
    justify-self: start;
    width: min(280px, 100%);
    align-items: stretch;
  }
  .spectator-note {
    text-align: left;
  }
}
</style>
