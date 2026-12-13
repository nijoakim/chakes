<!--
  SetupPreview — the starting position of the selected settings, from white's
  side, with the upside-down option as a switch underneath (it is an option
  about the starting position, so its effect shows right above it). Clicking a
  piece emits `select-piece` for the movement guide.
-->

<script setup lang="ts">
import { computed } from 'vue'
import type { InitialBoardResponse } from '@/services/types'
import { isLightSquare } from '@/chakes/square'
import { orientedSquares } from '@/chakes/orientation'
import BoardGrid from '@/components/board/BoardGrid.vue'
import BoardSquare from '@/components/board/BoardSquare.vue'
import PieceSprite from '@/components/chakes/PieceSprite.vue'

const props = defineProps<{
  /** The position to show; may be for previous settings while `loading`. */
  board: InitialBoardResponse | null
  loading?: boolean
  /** Why the preview could not be loaded, if it could not. */
  error?: string | null
  /** Piece currently shown in the movement guide (highlighted on the board). */
  selectedPiece?: string | null
  /** Rules text for the upside-down option. */
  upsideDownDescription?: string
}>()

const upsideDown = defineModel<boolean>('upsideDown', { required: true })

const emit = defineEmits<{
  (e: 'select-piece', name: string): void
  (e: 'retry'): void
}>()

const squares = computed(() => {
  const b = props.board?.board
  return b ? orientedSquares(b.length, b[0]?.length ?? 0, 'white') : null
})
const cols = computed(() => props.board?.size_x ?? 8)
const squareSize = computed(() => {
  const max = cols.value > 8 ? 30 : 32
  return `min(${max}px, calc((100vw - 56px) / ${cols.value}))`
})
</script>

<template>
  <section
    class="card preview-card"
    aria-labelledby="setup-preview-heading"
    :aria-busy="loading"
  >
    <div class="card-head">
      <h2 id="setup-preview-heading">
        Starting position
      </h2>
      <span class="hint">Tap a piece to see how it moves</span>
    </div>
    <div
      v-if="error"
      class="load-error"
      role="alert"
    >
      <p>The starting position could not be loaded: {{ error }}</p>
      <button
        type="button"
        @click="emit('retry')"
      >
        Retry
      </button>
    </div>
    <BoardGrid
      v-else-if="squares && board"
      v-slot="{ cell: [r, c] }"
      class="board-preview"
      :class="{ stale: loading }"
      :cells="squares"
      :square-size="squareSize"
    >
      <BoardSquare
        :light="isLightSquare([r, c])"
        :selected="!!selectedPiece && board.board[r]?.[c]?.name === selectedPiece"
      >
        <button
          v-if="board.board[r]?.[c]"
          type="button"
          class="preview-piece"
          tabindex="-1"
          :aria-label="`${board.board[r][c]!.owner} ${board.board[r][c]!.name}: show how it moves`"
          @click="emit('select-piece', board.board[r][c]!.name)"
        >
          <PieceSprite
            :name="board.board[r][c]!.name"
            :color="board.board[r][c]!.owner"
          />
        </button>
      </BoardSquare>
    </BoardGrid>
    <p
      v-else
      class="loading"
      role="status"
    >
      Loading…
    </p>

    <div class="option">
      <label class="switch-label">
        <input
          v-model="upsideDown"
          type="checkbox"
          role="switch"
          class="switch"
          :aria-describedby="upsideDownDescription ? 'setup-upside-down-desc' : undefined"
        >
        Upside-down chess
      </label>
      <p
        v-if="upsideDownDescription"
        id="setup-upside-down-desc"
        class="description"
      >
        {{ upsideDownDescription }}
      </p>
    </div>
  </section>
</template>

<style scoped src="./setupCard.css"></style>

<style scoped>
.board-preview {
  align-self: center;
  border-width: 1px;
  transition: opacity 0.12s;
}
.board-preview.stale {
  opacity: 0.55;
}
.preview-piece {
  all: unset;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.option {
  border-top: 1px solid var(--border);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.switch-label {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-h);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
/* A pill switch, in the cooldown adjusters' pill shape. */
.switch {
  appearance: none;
  flex: none;
  position: relative;
  width: 40px;
  height: 24px;
  margin: 0;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--code-bg);
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s;
}
.switch::before {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--text);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
  transition: transform 0.15s, background-color 0.15s;
}
.switch:checked {
  background: var(--accent);
  border-color: var(--accent);
}
.switch:checked::before {
  transform: translateX(16px);
  background: var(--accent-fg);
}
.switch:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .switch,
  .switch::before {
    transition: none;
  }
}
</style>
