<!--
  GameSetup — the host's game settings: variant, cooldowns, starting-position
  preview and piece guide, and the Start button. Emits `start` with the
  settings; the parent sets `busy` while it creates the game.

  Data flows: the catalog store (game types, piece guides), the selected
  variant's piece definitions and the setup preview. Each request is keyed by
  the settings it is for and only the latest one may update the screen
  (./setup/useLatestRequest.ts). Start stays disabled until the selected
  variant's pieces are loaded and every cooldown field is valid, so the
  cooldowns sent always belong to the selected variant.
-->

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useCatalogStore } from '@/stores/catalog'
import { getPieceDefs, getSetupPreview } from '@/services/catalogApi'
import type { GameSettings } from '@/chakes/types'
import VariantPicker from './setup/VariantPicker.vue'
import CooldownEditor from './setup/CooldownEditor.vue'
import SetupPreview from './setup/SetupPreview.vue'
import PieceGuideCard from './setup/PieceGuideCard.vue'
import { isOverride, resolveCooldowns, retainOffsets, stateFromCooldowns } from './setup/cooldowns'
import { guidePieceFor, sortPieceDefs } from './setup/pieces'
import { useLatestRequest } from './setup/useLatestRequest'

const props = withDefaults(defineProps<{
  /** Settings to start from, e.g. those of the previous game. */
  initialSettings?: GameSettings
  /** The parent is creating the game: Start is disabled and shows progress. */
  busy?: boolean
}>(), { initialSettings: undefined, busy: false })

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
const guideCard = ref<InstanceType<typeof PieceGuideCard> | null>(null)

// Keep a valid selection: default to the variant's signature (non-orthodox) piece.
watch(defs.data, (d) => {
  if (d) guidePiece.value = guidePieceFor(d, guidePiece.value)
})

function showGuide(name: string) {
  guidePiece.value = name
  // In the single-column layout the guide may be off screen.
  if (window.matchMedia?.('(max-width: 860px)').matches) {
    void nextTick(() => guideCard.value?.reveal())
  }
}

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

const summary = computed(() => {
  const info = gameTypes.value.find((gt) => gt.id === selectedGameType.value)
  const parts = [info?.name ?? selectedGameType.value, `${baseCooldown.value}s base cooldown`]
  const overrides = pieceDefs.value.filter((p) => isOverride(cooldownOffsets.value, p.name)).length
  if (overrides) parts.push(`${overrides} custom`)
  if (upsideDown.value) parts.push('upside-down')
  return parts.join(' · ')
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
          :option-descriptions="optionDescriptions"
          :error="catalogError"
          @retry="catalog.load()"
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
          ref="guideCard"
          :game-type="selectedGameType"
          :piece-name="guidePiece"
        />
      </div>
    </div>

    <div class="start-bar">
      <div class="start-info">
        <span class="summary">{{ summary }}</span>
        <span
          class="start-hint"
          role="status"
        >{{ busy ? 'Starting the game…' : (startBlocker ?? '') }}</span>
      </div>
      <button
        type="button"
        class="editor-btn"
        title="Design your own board and starting position"
        @click="emit('open-editor')"
      >
        Variant editor
      </button>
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
  justify-content: flex-end;
  gap: 16px;
  background: var(--bg);
  border-top: 1px solid var(--border);
}
.start-info {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  min-width: 0;
}
.summary {
  font-size: 14px;
  color: var(--text);
  min-width: 0;
}
.start-hint {
  font-size: 12px;
  color: var(--text);
}
.editor-btn {
  flex: none;
}
.start-btn {
  padding: 10px 32px;
  font-size: 17px;
  flex: none;
}
.start-btn[aria-busy='true'] {
  cursor: progress;
}

/* Single column on narrow screens: variant, board, guide, then cooldowns.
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
  .guide-card { order: 3; }
  .cooldown-card { order: 4; }
  .start-bar {
    padding: 10px 0 calc(10px + env(safe-area-inset-bottom));
  }
  .summary {
    font-size: 13px;
  }
  .start-btn {
    padding: 10px 22px;
  }
}
</style>
