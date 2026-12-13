<!--
  VariantEditor — a mock board/variant editor. Everything is local: you can
  size the board, paint pieces on it, load a built-in variant's starting
  position as a template and fill in a name and description, but nothing is
  sent to the server and saving/playing is not wired up yet.
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useCatalogStore } from '@/stores/catalog'
import { getSetupPreview } from '@/services/catalogApi'
import { pieceImages } from '@/assets/pieceImages'
import type { Board, Color } from '@/services/types'
import { isLightSquare, type Square } from '@/chakes/square'
import { orientedSquares } from '@/chakes/orientation'
import BoardGrid from '@/components/board/BoardGrid.vue'
import BoardSquare from '@/components/board/BoardSquare.vue'
import PieceSprite from '@/components/chakes/PieceSprite.vue'

const emit = defineEmits<{ (e: 'close'): void }>()

const catalog = useCatalogStore()
const { pieceDefs, gameTypes } = storeToRefs(catalog)

const MIN_SIZE = 4
const MAX_SIZE = 12

// --- Board ------------------------------------------------------------------

const rows = ref(8)
const cols = ref(8)
/** Board space: row 0 is white's back rank. */
const board = ref<Board>(emptyBoard(8, 8))

function emptyBoard(r: number, c: number): Board {
  return Array.from({ length: r }, () => Array.from({ length: c }, () => null))
}

/** Resize, keeping whatever still fits. */
watch([rows, cols], ([r, c]) => {
  const old = board.value
  board.value = Array.from({ length: r }, (_, y) =>
    Array.from({ length: c }, (_, x) => old[y]?.[x] ?? null))
})

function step(dim: 'rows' | 'cols', delta: number) {
  const target = dim === 'rows' ? rows : cols
  target.value = Math.min(MAX_SIZE, Math.max(MIN_SIZE, target.value + delta))
}

const displaySquares = computed(() => orientedSquares(rows.value, cols.value, 'white'))
/** Square size is worked out in CSS (see .editor-board) from these. */
const boardStyle = computed(() => ({
  '--cols': cols.value,
  '--sq-max': Math.max(rows.value, cols.value) > 8 ? '40px' : '52px',
}))

// --- Tools ------------------------------------------------------------------

type Tool = { kind: 'piece'; name: string } | { kind: 'erase' }

const ORTHODOX_ORDER = ['King', 'Queen', 'Rook', 'Bishop', 'Knight', 'Pawn']

/** Orthodox pieces first, then every other known piece (catalog or artwork) A–Z. */
const paletteNames = computed(() => {
  const all = new Set([...pieceDefs.value.map((p) => p.name), ...Object.keys(pieceImages)])
  const fairy = [...all].filter((n) => !ORTHODOX_ORDER.includes(n)).sort((a, b) => a.localeCompare(b))
  return [...ORTHODOX_ORDER.filter((n) => all.has(n)), ...fairy]
})

const tool = ref<Tool>({ kind: 'piece', name: 'King' })
const paintColor = ref<Color>('white')
const mirror = ref(true)

function isToolPiece(name: string) {
  return tool.value.kind === 'piece' && tool.value.name === name
}

function mirrored([r, c]: Square): Square {
  return [rows.value - 1 - r, c]
}

function setSquare([r, c]: Square, value: Board[number][number]) {
  const row = board.value[r]
  if (row) row[c] = value
}

function apply(sq: Square, erase = false) {
  const t = erase ? { kind: 'erase' as const } : tool.value
  if (t.kind === 'erase') {
    setSquare(sq, null)
    if (mirror.value) setSquare(mirrored(sq), null)
    return
  }
  setSquare(sq, { name: t.name, owner: paintColor.value })
  if (mirror.value) {
    const m = mirrored(sq)
    if (m[0] !== sq[0]) setSquare(m, { name: t.name, owner: paintColor.value === 'white' ? 'black' : 'white' })
  }
}

// Drag to paint: holding the button down paints every square entered.
const painting = ref<null | 'paint' | 'erase'>(null)

function onPointerDown(sq: Square, e: PointerEvent) {
  if (e.button !== 0 && e.button !== 2) return
  painting.value = e.button === 2 ? 'erase' : 'paint'
  // Touch pointers are captured by the first square; release so that
  // pointerenter fires on the squares a finger drags over.
  const el = e.target as Element
  if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
  apply(sq, painting.value === 'erase')
}
function onPointerEnter(sq: Square) {
  if (painting.value) apply(sq, painting.value === 'erase')
}
function stopPainting() {
  painting.value = null
}

// --- Templates / actions ----------------------------------------------------

const template = ref('')
const loadError = ref('')
const loading = ref(false)

async function loadTemplate() {
  if (!template.value) return
  loading.value = true
  loadError.value = ''
  try {
    const res = await getSetupPreview(template.value, false)
    rows.value = res.size_y
    cols.value = res.size_x
    board.value = res.board.map((row) => row.map((p) => (p ? { ...p } : null)))
    if (!variantName.value) {
      const gt = gameTypes.value.find((g) => g.id === template.value)
      variantName.value = gt ? `My ${gt.name}` : ''
    }
  } catch {
    loadError.value = 'Could not load that starting position.'
  } finally {
    loading.value = false
  }
}

function clearBoard() {
  board.value = emptyBoard(rows.value, cols.value)
}

/** Copy white's half onto black's, mirrored across the middle rank. */
function mirrorWhiteToBlack() {
  const half = Math.floor(rows.value / 2)
  for (let r = 0; r < half; r++) {
    for (let c = 0; c < cols.value; c++) {
      const p = board.value[r]?.[c]
      setSquare(mirrored([r, c]), p?.owner === 'white' ? { name: p.name, owner: 'black' } : null)
    }
  }
}

// --- Metadata & checks ------------------------------------------------------

const variantName = ref('')
const description = ref('')

const counts = computed(() => {
  const out: Record<string, { white: number; black: number }> = {}
  for (const row of board.value) {
    for (const p of row) {
      if (!p) continue
      out[p.name] ??= { white: 0, black: 0 }
      out[p.name]![p.owner]++
    }
  }
  return Object.entries(out).sort(([a], [b]) => a.localeCompare(b))
})

const warnings = computed(() => {
  const w: string[] = []
  const kings = Object.fromEntries(counts.value)['King'] ?? { white: 0, black: 0 }
  for (const side of ['white', 'black'] as const) {
    if (kings[side] === 0) w.push(`${side === 'white' ? 'White' : 'Black'} has no King.`)
    if (kings[side] > 1) w.push(`${side === 'white' ? 'White' : 'Black'} has ${kings[side]} Kings.`)
  }
  if (!variantName.value.trim()) w.push('Give the variant a name.')
  return w
})
</script>

<template>
  <div
    class="variant-editor"
    @pointerup="stopPainting"
    @pointerleave="stopPainting"
  >
    <div class="editor-head">
      <button
        class="back-btn"
        @click="emit('close')"
      >
        &larr; <span class="wide-only">Back to game setup</span><span class="narrow-only">Setup</span>
      </button>
      <h2>Variant editor</h2>
      <span
        class="mock-badge"
        title="This editor is a mock-up: nothing is saved or sent to the server."
      ><span class="wide-only">Preview · </span>not saved</span>
    </div>

    <div class="editor-columns">
      <!-- Palette -->
      <section
        class="card palette-card"
        aria-labelledby="editor-palette-heading"
      >
        <div class="palette-head">
          <h3 id="editor-palette-heading">
            Pieces
          </h3>
          <div
            class="color-toggle"
            role="radiogroup"
            aria-label="Piece colour"
          >
            <label
              v-for="c in (['white', 'black'] as const)"
              :key="c"
              :class="{ active: paintColor === c }"
            >
              <input
                v-model="paintColor"
                type="radio"
                name="editor-color"
                :value="c"
              >
              {{ c === 'white' ? 'White' : 'Black' }}
            </label>
          </div>
        </div>
        <div class="palette">
          <button
            v-for="name in paletteNames"
            :key="name"
            class="palette-btn"
            :aria-pressed="isToolPiece(name)"
            :title="name"
            @click="tool = { kind: 'piece', name }"
          >
            <BoardSquare
              class="palette-square"
              :light="paintColor === 'black'"
            >
              <PieceSprite
                :name="name"
                :color="paintColor"
              />
            </BoardSquare>
            <span class="palette-name">{{ name }}</span>
          </button>
          <button
            class="palette-btn erase-btn"
            :aria-pressed="tool.kind === 'erase'"
            title="Eraser (or right-click a square)"
            @click="tool = { kind: 'erase' }"
          >
            <span
              class="erase-icon"
              aria-hidden="true"
            >&#x2715;</span>
            <span class="palette-name">Eraser</span>
          </button>
        </div>
        <label class="checkbox-label">
          <input
            v-model="mirror"
            type="checkbox"
          >
          Mirror for the other side
        </label>
        <p class="hint">
          <span class="mouse-only">Click or drag to place. Right-click to erase.</span>
          <span class="touch-only">Tap or drag to place. Use the eraser to remove.</span>
        </p>
      </section>

      <!-- Board -->
      <section
        class="card board-card"
        aria-labelledby="editor-board-heading"
      >
        <div class="card-head">
          <h3 id="editor-board-heading">
            Board
          </h3>
          <div class="size-controls">
            <span class="stepper">
              <button
                aria-label="Fewer ranks"
                :disabled="rows <= MIN_SIZE"
                @click="step('rows', -1)"
              >−</button>
              <span>{{ rows }} ranks</span>
              <button
                aria-label="More ranks"
                :disabled="rows >= MAX_SIZE"
                @click="step('rows', 1)"
              >+</button>
            </span>
            <span class="stepper">
              <button
                aria-label="Fewer files"
                :disabled="cols <= MIN_SIZE"
                @click="step('cols', -1)"
              >−</button>
              <span>{{ cols }} files</span>
              <button
                aria-label="More files"
                :disabled="cols >= MAX_SIZE"
                @click="step('cols', 1)"
              >+</button>
            </span>
          </div>
        </div>

        <BoardGrid
          v-slot="{ cell }"
          class="editor-board"
          :cells="displaySquares"
          :style="boardStyle"
          @contextmenu.prevent
        >
          <BoardSquare
            :light="isLightSquare(cell)"
            class="editor-square"
            @pointerdown.prevent="onPointerDown(cell, $event)"
            @pointerenter="onPointerEnter(cell)"
          >
            <PieceSprite
              v-if="board[cell[0]]?.[cell[1]]"
              :name="board[cell[0]]![cell[1]]!.name"
              :color="board[cell[0]]![cell[1]]!.owner"
            />
          </BoardSquare>
        </BoardGrid>

        <div class="board-actions">
          <select
            v-model="template"
            aria-label="Start from a variant"
          >
            <option
              value=""
              disabled
            >
              Start from…
            </option>
            <option
              v-for="gt in gameTypes"
              :key="gt.id"
              :value="gt.id"
            >
              {{ gt.name }}
            </option>
          </select>
          <button
            :disabled="!template || loading"
            @click="loadTemplate"
          >
            {{ loading ? 'Loading…' : 'Load' }}
          </button>
          <button
            class="mirror-btn"
            title="Copy White's half onto Black's side"
            @click="mirrorWhiteToBlack"
          >
            <span class="wide-only">Mirror White → Black</span><span class="narrow-only">Mirror to Black</span>
          </button>
          <button @click="clearBoard">
            Clear
          </button>
        </div>
        <p
          v-if="loadError"
          class="error"
          role="alert"
        >
          {{ loadError }}
        </p>
      </section>

      <!-- Details -->
      <section
        class="card details-card"
        aria-labelledby="editor-details-heading"
      >
        <h3 id="editor-details-heading">
          Details
        </h3>
        <label class="field">
          <span>Name</span>
          <input
            v-model="variantName"
            placeholder="e.g. Knightmare"
            maxlength="40"
          >
        </label>
        <label class="field">
          <span>Description</span>
          <textarea
            v-model="description"
            rows="3"
            placeholder="What makes this variant different?"
          />
        </label>

        <div class="field">
          <span>Pieces on the board</span>
          <table
            v-if="counts.length"
            class="count-table"
          >
            <thead>
              <tr>
                <th scope="col">
                  Piece
                </th>
                <th scope="col">
                  White
                </th>
                <th scope="col">
                  Black
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="[name, n] in counts"
                :key="name"
              >
                <td>{{ name }}</td>
                <td>{{ n.white }}</td>
                <td>{{ n.black }}</td>
              </tr>
            </tbody>
          </table>
          <p
            v-else
            class="hint"
          >
            The board is empty.
          </p>
        </div>

        <ul
          v-if="warnings.length"
          class="warnings"
        >
          <li
            v-for="w in warnings"
            :key="w"
          >
            {{ w }}
          </li>
        </ul>

        <div class="details-actions">
          <button
            disabled
            title="Not available yet — this editor is a mock-up"
          >
            Save variant
          </button>
          <button
            class="primary"
            disabled
            title="Not available yet — this editor is a mock-up"
          >
            Play this variant
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.variant-editor {
  width: 100%;
  max-width: 1180px;
  box-sizing: border-box;
  padding: 0 20px;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.editor-head {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.editor-head h2 {
  margin: 0;
  font-size: 20px;
}
.back-btn {
  font-size: 13px;
  padding: 4px 10px;
}
.mock-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px dashed var(--status-anti-border);
  background: var(--status-anti-bg);
  color: var(--status-anti-fg);
}
.editor-columns {
  display: grid;
  grid-template-columns: 220px auto minmax(220px, 1fr);
  gap: 16px;
  align-items: start;
}
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 4px);
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.card h3 {
  font-size: 15px;
  margin: 0;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.hint {
  font-size: 13px;
  color: var(--text);
  margin: 0;
}

/* Palette */
.palette-head {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.color-toggle {
  display: flex;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  overflow: hidden;
}
.color-toggle label {
  flex: 1;
  text-align: center;
  padding: 4px 0;
  font-size: 14px;
  cursor: pointer;
  color: var(--text-h);
}
.color-toggle label.active {
  background: var(--accent);
  color: var(--accent-fg);
  font-weight: 600;
}
.color-toggle label:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.color-toggle input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}
.palette {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 420px;
  overflow-y: auto;
}
.palette-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 6px;
  border: 1px solid transparent;
  background: transparent;
  text-align: left;
  font-size: 14px;
  font-weight: 500;
}
.palette-btn:hover {
  background: var(--surface-hover);
}
.palette-btn[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
}
.palette-square {
  --sq: 28px;
  border-radius: 3px;
  flex: none;
}
.erase-icon {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  border: 1px dashed var(--border-strong);
  border-radius: 3px;
}
.checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: var(--text-h);
  cursor: pointer;
}

/* Board */
.size-controls {
  display: flex;
  gap: 8px;
}
.stepper {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--code-bg);
}
.stepper button {
  width: 24px;
  height: 24px;
  padding: 0;
  line-height: 1;
}
.editor-board {
  --sq: var(--sq-max);
  align-self: center;
  touch-action: none;
}
.editor-square {
  cursor: crosshair;
}
@media (hover: hover) {
  .editor-square:hover {
    box-shadow: inset 0 0 0 3px var(--accent);
  }
}
.board-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.board-actions button,
.board-actions select {
  font-size: 13px;
  padding: 4px 10px;
}
.mirror-btn {
  margin-left: auto;
}
.error {
  font-size: 13px;
  color: var(--status-check-fg);
  margin: 0;
}

/* Details */
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-h);
}
.field input,
.field textarea {
  font: inherit;
  font-weight: 400;
  font-size: 14px;
  resize: vertical;
}
.count-table {
  border-collapse: collapse;
  font-size: 13px;
  font-weight: 400;
  width: 100%;
}
.count-table th,
.count-table td {
  text-align: left;
  padding: 2px 6px;
  border-bottom: 1px solid var(--border);
  font-variant-numeric: tabular-nums;
}
.count-table th {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text);
}
.warnings {
  margin: 0;
  padding: 8px 12px 8px 28px;
  font-size: 13px;
  border-radius: var(--radius);
  background: var(--status-anti-bg);
  color: var(--status-anti-fg);
  border: 1px solid var(--status-anti-border);
}
.details-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

/* Text that only applies to one kind of screen or pointer. */
.narrow-only,
.touch-only {
  display: none;
}
@media (pointer: coarse) {
  .mouse-only { display: none; }
  .touch-only { display: inline; }
}

/* Single column: board first, the palette right under it, details last. */
@media (max-width: 1060px) {
  .editor-columns {
    grid-template-columns: 1fr;
  }
  .board-card { order: 1; }
  .palette-card { order: 2; }
  .details-card { order: 3; }
  .palette {
    flex-direction: row;
    flex-wrap: wrap;
    max-height: none;
  }
}

/* Phones. */
@media (max-width: 600px) {
  .variant-editor {
    padding: 0 0 64px; /* room to scroll past the floating sound control */
    gap: 12px;
  }
  .wide-only { display: none; }
  .narrow-only { display: inline; }

  .editor-head {
    flex-wrap: nowrap;
    gap: 8px;
  }
  .editor-head h2 {
    font-size: 18px;
    white-space: nowrap;
  }
  .back-btn {
    flex: none;
    padding: 4px 8px;
  }
  .mock-badge {
    margin-left: auto;
    white-space: nowrap;
  }
  .editor-columns {
    gap: 12px;
  }
  .card {
    padding: 12px;
  }

  /* Board: fill the card's width, capped at the desktop size. */
  .board-card {
    container-type: inline-size;
  }
  .editor-board {
    --sq: min(var(--sq-max), calc((100cqi - 4px) / var(--cols)));
  }
  .size-controls {
    margin-left: auto;
  }
  .board-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  .board-actions .mirror-btn {
    margin-left: 0;
  }

  /* Palette: colour toggle beside the heading, pieces in one swipeable row. */
  .palette-head {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
  .color-toggle {
    flex: 0 1 160px;
  }
  .palette {
    flex-wrap: nowrap;
    overflow-x: auto;
    gap: 4px;
    margin: 0 -12px;
    padding: 0 12px 4px;
    scroll-snap-type: x proximity;
    scroll-padding-inline: 12px;
    scrollbar-width: thin;
  }
  .palette-btn {
    flex: none;
    width: 64px;
    flex-direction: column;
    gap: 2px;
    padding: 4px 2px;
    scroll-snap-align: start;
  }
  .palette-square,
  .erase-icon {
    --sq: 40px;
    width: 40px;
    height: 40px;
  }
  .palette-name {
    max-width: 100%;
    font-size: 11px;
    line-height: 1.3;
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .details-actions button {
    flex: 1;
    padding: 8px;
    font-size: 15px;
    white-space: nowrap;
  }
}
</style>
