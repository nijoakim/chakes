<!--
  PieceGuideCard — how the selected piece moves, from the variant's movement
  guides (fetched through the catalog store and cached per variant).
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useCatalogStore } from '@/stores/catalog'
import { errorMessage } from '@/services/catalogApi'
import PieceMoveDiagram from '../PieceMoveDiagram.vue'

const props = defineProps<{
  gameType: string
  /** Piece to explain; null while none is chosen. */
  pieceName: string | null
}>()

const catalog = useCatalogStore()
const root = ref<HTMLElement | null>(null)

const guides = computed(() => catalog.pieceGuides[props.gameType] ?? null)
const guide = computed(() => guides.value?.find((g) => g.name === props.pieceName) ?? null)
const error = ref<string | null>(null)

let seq = 0
async function load(gameType: string) {
  const mine = ++seq
  error.value = null
  try {
    await catalog.loadPieceGuide(gameType)
  } catch (err) {
    if (mine === seq) error.value = errorMessage(err)
  }
}

watch(() => props.gameType, (gt) => void load(gt), { immediate: true })

/** Scroll the card into view (it may be off screen in the single-column layout). */
function reveal() {
  root.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

defineExpose({ reveal })
</script>

<template>
  <section
    ref="root"
    class="card guide-card"
    aria-labelledby="setup-guide-heading"
    aria-live="polite"
  >
    <h2 id="setup-guide-heading">
      <template v-if="guide">
        How the {{ guide.name }} moves
      </template>
      <template v-else>
        Piece guide
      </template>
    </h2>
    <template v-if="guide">
      <PieceMoveDiagram
        :guide="guide"
        :board-size="168"
      />
      <p
        v-if="guide.notes"
        class="description small notes"
      >
        {{ guide.notes }}
      </p>
    </template>
    <div
      v-else-if="error"
      class="load-error"
      role="alert"
    >
      <p>The piece guide could not be loaded: {{ error }}</p>
      <button
        type="button"
        @click="load(gameType)"
      >
        Retry
      </button>
    </div>
    <p
      v-else-if="guides && pieceName === null"
      class="description small"
    >
      Select a piece to see how it moves.
    </p>
    <p
      v-else
      class="loading"
    >
      Loading…
    </p>
  </section>
</template>

<style scoped src="./setupCard.css"></style>

<style scoped>
.notes {
  border-top: 1px solid var(--border);
  padding-top: 8px;
}
</style>
