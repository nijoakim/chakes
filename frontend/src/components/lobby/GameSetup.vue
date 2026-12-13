<!--
  GameSetup — the host's game settings: variant, cooldowns, starting-position
  preview and piece guide, and the Start button. Emits `start` with the
  settings; the parent sets `busy` while it creates the game.

  Layout: two columns on wide screens (settings | board and guide). On phones
  one column — variant, starting position, cooldowns — and the piece guide
  opens as a bottom sheet when a piece is tapped, so tapping a dial does not
  scroll the page away from it. The sticky start bar sums up the settings as
  chips and says whether the opponent is here yet.

  Data flows: the catalog store (game types, piece guides), the selected
  variant's piece definitions and the setup preview. Each request is keyed by
  the settings it is for and only the latest one may update the screen
  (./setup/useLatestRequest.ts). Start stays disabled until the selected
  variant's pieces are loaded and every cooldown field is valid, so the
  cooldowns sent always belong to the selected variant.
-->

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useCatalogStore } from '@/stores/catalog'
import { getPieceDefs, getSetupPreview } from '@/services/catalogApi'
import type { GameSettings } from '@/chakes/types'
import VariantPicker from './setup/VariantPicker.vue'
import CooldownEditor from './setup/CooldownEditor.vue'
import SetupPreview from './setup/SetupPreview.vue'
import PieceGuideCard from './setup/PieceGuideCard.vue'
import { concreteCooldown, isOverride, resolveCooldowns, retainOffsets, stateFromCooldowns } from './setup/cooldowns'
import { guidePieceFor, sortPieceDefs } from './setup/pieces'
import { useLatestRequest } from './setup/useLatestRequest'
import { NARROW_QUERY, useMediaQuery } from '@/composables/useMediaQuery'

const props = withDefaults(defineProps<{
  /** Settings to start from, e.g. those of the previous game. */
  initialSettings?: GameSettings
  /** The parent is creating the game: Start is disabled and shows progress. */
  busy?: boolean
  /** Whether the opponent has joined; null while unknown, undefined to not show it. */
  opponentJoined?: boolean | null
}>(), { initialSettings: undefined, busy: false, opponentJoined: undefined })

const emit = defineEmits<{
  (e: 'start', payload: GameSettings): void
  (e: 'open-editor'): void
}>()

const catalog = useCatalogStore()
const { gameTypes, optionDescriptions, error: catalogError } = storeToRefs(catalog)
// Usually already loaded by the lobby; a no-op then. Never rejects.
onMounted(() => void catalog.load())

const selectedGameType = ref(props.initialSettings?.gameType ?? 'orthodox')
const upsideDown = ref(props.initialSettings?.upsideDown ?? false)

const initialCooldowns = stateFromCooldowns(props.initialSettings?.cooldowns)
const baseCooldown = ref(initialCooldowns.base)
const cooldownOffsets = ref(initialCooldowns.offsets)
const cooldownErrors = ref(false)

// --- Data -----------------------------------------------------------------

const defs = useLatestRequest(selectedGameType, async (gameType) => sortPieceDefs(await getPieceDefs(gameType)))
const preview = useLatestRequest(
  () => ({ gameType: selectedGameType.value, upsideDown: upsideDown.value }),
  (k) => getSetupPreview(k.gameType, k.upsideDown),
)

/** Pieces to list: the selected variant's, or the previous one's while loading. */
const pieceDefs = computed(() => defs.data.value ?? [])

// Keep the offsets of pieces the new variant shares; new pieces follow the base.
watch(defs.data, (d) => {
  if (d) cooldownOffsets.value = retainOffsets(cooldownOffsets.value, d.map((p) => p.name))
})

// --- Piece guide ----------------------------------------------------------

const guidePiece = ref<string | null>(null)

// Keep a valid selection: default to the variant's signature (non-orthodox) piece.
watch(defs.data, (d) => {
  if (d) guidePiece.value = guidePieceFor(d, guidePiece.value)
})

/** The guide piece's cooldown as currently set, if it is one of the listed pieces. */
const guideCooldown = computed(() => {
  const name = guidePiece.value
  if (!name || !pieceDefs.value.some((p) => p.name === name)) return null
  return concreteCooldown({ base: baseCooldown.value, offsets: cooldownOffsets.value }, name)
})

/** Phones: the guide is a bottom sheet (a modal <dialog>) instead of a card. */
const narrow = useMediaQuery(NARROW_QUERY)
const sheet = ref<HTMLDialogElement | null>(null)

function showGuide(name: string) {
  guidePiece.value = name
  const el = sheet.value
  if (narrow.value && el && !el.open) el.showModal?.()
}

function closeSheet() {
  sheet.value?.close?.()
}

/** A click on the backdrop lands on the dialog itself; inside it, on its content. */
function onSheetClick(event: MouseEvent) {
  if (event.target === sheet.value) closeSheet()
}

// Leaving the phone layout with the sheet open: the guide is a card again.
watch(narrow, (n) => { if (!n) closeSheet() })

// --- Start ----------------------------------------------------------------

/** Why Start is disabled, if it is (other than `busy`). */
const startBlocker = computed<string | null>(() => {
  if (defs.status.value === 'loading') return 'Loading the pieces…'
  if (defs.status.value === 'error') return 'The pieces of this variant could not be loaded.'
  if (cooldownErrors.value) return 'Fix the highlighted cooldowns to start.'
  return null
})
const canStart = computed(() => !props.busy && startBlocker.value === null)

function onStart() {
  // 'ready' means defs.data holds the selected variant's pieces (see useLatestRequest).
  const current = defs.data.value
  if (!canStart.value || !current) return
  emit('start', {
    gameType: selectedGameType.value,
    cooldowns: resolveCooldowns({ base: baseCooldown.value, offsets: cooldownOffsets.value }, current),
    upsideDown: upsideDown.value,
  })
}

const variantName = computed(() =>
  gameTypes.value.find((gt) => gt.id === selectedGameType.value)?.name ?? selectedGameType.value
)
const customCount = computed(() => pieceDefs.value.filter((p) => isOverride(cooldownOffsets.value, p.name)).length)

/** First line of the start bar: why Start is blocked, else the opponent's status. */
const startStatus = computed<{ text: string; kind: 'busy' | 'blocked' | 'joined' | 'waiting' | null }>(() => {
  if (props.busy) return { text: 'Starting the game…', kind: 'busy' }
  if (startBlocker.value) return { text: startBlocker.value, kind: 'blocked' }
  if (props.opponentJoined === true) return { text: 'Opponent is here', kind: 'joined' }
  if (props.opponentJoined === false) return { text: 'Waiting for an opponent', kind: 'waiting' }
  return { text: '', kind: null }
})
</script>

<template>
  <div class="game-setup">
    <div class="setup-columns">
      <div class="col col-settings">
        <VariantPicker
          v-model:game-type="selectedGameType"
          v-model:upside-down="upsideDown"
          :game-types="gameTypes"
          :error="catalogError"
          :upside-down-description="optionDescriptions.upside_down"
          @retry="catalog.load()"
          @open-editor="emit('open-editor')"
        />
        <CooldownEditor
          v-model:base="baseCooldown"
          v-model:offsets="cooldownOffsets"
          v-model:has-errors="cooldownErrors"
          :piece-defs="pieceDefs"
          :loading="defs.status.value === 'loading'"
          :error="defs.error.value"
          :description="optionDescriptions.cooldown"
          :selected-piece="guidePiece"
          @select-piece="showGuide"
          @retry="defs.retry()"
        />
      </div>

      <div class="col col-board">
        <SetupPreview
          :board="preview.data.value"
          :loading="preview.status.value === 'loading'"
          :error="preview.error.value"
          :selected-piece="guidePiece"
          @select-piece="showGuide"
          @retry="preview.retry()"
        />
        <PieceGuideCard
          v-if="!narrow"
          :game-type="selectedGameType"
          :piece-name="guidePiece"
          :cooldown="guideCooldown"
        />
      </div>
    </div>

    <dialog
      v-if="narrow"
      ref="sheet"
      class="guide-sheet"
      aria-labelledby="setup-guide-heading"
      @click="onSheetClick"
    >
      <PieceGuideCard
        :game-type="selectedGameType"
        :piece-name="guidePiece"
        :cooldown="guideCooldown"
        dismissible
        @close="closeSheet"
      />
    </dialog>

    <div class="start-bar">
      <div class="start-info">
        <span
          class="start-status"
          :class="startStatus.kind"
          role="status"
        >
          <span
            v-if="startStatus.kind === 'joined' || startStatus.kind === 'waiting'"
            class="dot"
            aria-hidden="true"
          />{{ startStatus.text }}
        </span>
        <ul
          class="summary"
          aria-label="Game settings"
        >
          <li class="chip">
            {{ variantName }}
          </li>
          <li class="chip">
            <svg
              viewBox="0 0 24 24"
              class="stopwatch"
              aria-hidden="true"
            >
              <circle
                cx="12"
                cy="13.5"
                r="7.5"
              />
              <path d="M12 13.5V9.5M10 3h4M12 3v3" />
            </svg>{{ baseCooldown }}s<span class="visually-hidden">{{ ' base cooldown' }}</span>
          </li>
          <li
            v-if="customCount"
            class="chip custom"
          >
            {{ customCount }} custom
          </li>
          <li
            v-if="upsideDown"
            class="chip"
          >
            Upside-down
          </li>
        </ul>
      </div>
      <button
        type="button"
        class="primary start-btn"
        :disabled="!canStart"
        :aria-busy="busy"
        @click="onStart"
      >
        {{ busy ? 'Starting…' : 'Start game' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.game-setup {
  width: 100%;
  max-width: 1180px;
  box-sizing: border-box;
  padding: 0 20px;
  text-align: left;
}
.setup-columns {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}
.col {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.col-settings {
  flex: 1 1 0;
}
.col-board {
  flex: none;
  width: 400px;
}

/* Start bar: always reachable, sticks to the bottom of the viewport when the
   setup is taller than the screen. */
.start-bar {
  position: sticky;
  bottom: 0;
  z-index: 2;
  margin-top: 16px;
  padding: 10px 0;
  display: flex;
  align-items: center;
  gap: 16px;
  background: var(--bg);
  border-top: 1px solid var(--border);
}
.start-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  min-width: 0;
}
.start-status {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 18px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.start-status.blocked {
  color: var(--status-check-fg);
}
.start-status.joined {
  color: var(--accent);
}
.dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--border-strong);
  animation: pulse 1.4s ease-in-out infinite alternate;
}
.joined .dot {
  background: var(--accent);
  animation: none;
}
@keyframes pulse {
  from { opacity: 0.35; }
  to   { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .dot { animation: none; }
}

/* Settings chips, in the pill shape of the cooldown adjusters. */
.summary {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
  min-width: 0;
}
.chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--surface);
  font-size: 13px;
  font-weight: 600;
  color: var(--text-h);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.chip.custom {
  border-color: var(--board-cooldown-bar, #ffb02e);
  background: color-mix(in srgb, var(--board-cooldown-bar, #ffb02e) 14%, var(--surface));
}
.stopwatch {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
}
.start-btn {
  padding: 10px 32px;
  font-size: 17px;
  flex: none;
}
.start-btn[aria-busy='true'] {
  cursor: progress;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* Piece guide as a bottom sheet (phones only; never opened on wide screens). */
.guide-sheet {
  box-sizing: border-box;
  width: 100%;
  max-width: 560px;
  max-height: 85svh;
  margin: auto auto 0;
  padding: 0;
  border: none;
  background: transparent;
  overflow: auto;
  overscroll-behavior: contain;
}
.guide-sheet::backdrop {
  background: rgba(0, 0, 0, 0.4);
}
.guide-sheet[open] {
  animation: sheet-up 0.2s ease-out;
}
.guide-sheet :deep(.guide-card) {
  border-bottom: none;
  border-radius: 16px 16px 0 0;
  padding: 16px 16px calc(20px + env(safe-area-inset-bottom));
  box-shadow: var(--shadow);
}
@keyframes sheet-up {
  from { transform: translateY(40px); opacity: 0; }
  to   { transform: none; opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .guide-sheet[open] { animation: none; }
}

/* Single column on narrow screens: variant, board, then cooldowns.
   The cards are the setup components' root elements, so these rules reach them. */
@media (max-width: 860px) {
  .game-setup {
    padding: 0;
  }
  .setup-columns {
    flex-direction: column;
    align-items: stretch;
  }
  .col {
    display: contents;
  }
  .variant-card { order: 1; }
  .preview-card { order: 2; }
  .cooldown-card { order: 3; }
  .start-bar {
    gap: 12px;
    padding: 8px 0 calc(8px + env(safe-area-inset-bottom));
  }
  /* One line of chips; any that do not fit fade out under the button. */
  .start-info {
    align-items: flex-start;
  }
  .summary {
    flex-wrap: nowrap;
    justify-content: flex-start;
    max-width: 100%;
    box-sizing: border-box;
    padding-right: 20px; /* chips that fit end before the fade */
    overflow: hidden;
    mask-image: linear-gradient(to right, #000 calc(100% - 20px), transparent);
  }
  .start-btn {
    padding: 12px 20px;
    font-size: 16px;
  }
}
</style>
