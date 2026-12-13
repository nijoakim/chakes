<!--
  PieceGuideCard — how the selected piece moves, from the variant's movement
  guides (fetched through the catalog store and cached per variant). The head
  shows the piece on a dial face with its cooldown, tying it to its dial.
  With `dismissible` (the phone bottom sheet) it has a Done button that emits
  `close`.
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useCatalogStore } from '@/stores/catalog'
import { describeError } from '@/services/api'
import PieceSprite from '@/components/chakes/PieceSprite.vue'
import PieceMoveDiagram from '../PieceMoveDiagram.vue'

const props = defineProps<{
  gameType: string
  /** Piece to explain; null while none is chosen. */
  pieceName: string | null
  /** The piece's cooldown as currently set, in seconds. */
  cooldown?: number | null
  /** Show a Done button that emits `close`. */
  dismissible?: boolean
}>()

const emit = defineEmits<{ (e: 'close'): void }>()

const catalog = useCatalogStore()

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
    if (mine === seq) error.value = describeError(err)
  }
}

watch(() => props.gameType, (gt) => void load(gt), { immediate: true })
</script>

<template>
  <section
    class="card guide-card"
    aria-labelledby="setup-guide-heading"
    aria-live="polite"
  >
    <div class="guide-head">
      <span
        v-if="pieceName"
        class="face"
        aria-hidden="true"
      >
        <PieceSprite
          :name="pieceName"
          color="white"
          decorative
        />
      </span>
      <div class="titles">
        <h2 id="setup-guide-heading">
          <template v-if="guide">
            How the {{ guide.name }} moves
          </template>
          <template v-else>
            Piece guide
          </template>
        </h2>
        <span
          v-if="pieceName && cooldown != null"
          class="cooldown"
        >{{ cooldown }}s cooldown</span>
      </div>
      <button
        v-if="dismissible"
        type="button"
        class="head-btn done-btn"
        @click="emit('close')"
      >
        Done
      </button>
    </div>
    <template v-if="guide">
      <PieceMoveDiagram
        :guide="guide"
        :board-size="168"
      />
      <p
        v-if="guide.notes"
        class="description notes"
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
      class="description"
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
.guide-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
/* The piece on a dial face, as in the cooldown dials. */
.face {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--board-light);
  box-shadow: 0 0 0 3px var(--border);
}
.face :deep(.piece-img) {
  width: 80%;
  height: 80%;
}
.titles {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.cooldown {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.done-btn {
  flex: none;
  align-self: flex-start;
}
.notes {
  border-top: 1px solid var(--border);
  padding-top: 8px;
}
</style>
