<!--
  SetupPreview — the starting position of the selected settings, from white's
  side. Clicking a piece emits `select-piece` for the movement guide.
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
}>()

const emit = defineEmits<{
  (e: 'select-piece', name: string): void
  (e: 'retry'): void
}>()

const squares = computed(() => {
  const b = props.board?.board
  return b ? orientedSquares(b.length, b[0]?.length ?? 0, 'white') : null
})
const cols = computed(() => props.board?.size_x ?? 8)
// Fill the card's width (a size container, so `cqi` is its content width; the
// 2px is the board's border), up to a size that stays a preview on wide phones.
const squareSize = computed(() => `min(56px, calc((100cqi - 2px) / ${cols.value}))`)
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
  </section>
</template>

<style scoped src="./setupCard.css"></style>

<style scoped>
.preview-card {
  container-type: inline-size;
}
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
</style>
