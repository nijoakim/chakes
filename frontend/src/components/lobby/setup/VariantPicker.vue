<!--
  VariantPicker — the game type (radiogroup of pills) with its rules summary,
  and the upside-down option. Shows a loading note, or an error with a retry
  button, while the list of game types is not available.
-->

<script setup lang="ts">
import { computed } from 'vue'
import type { GameTypeInfo, OptionDescriptions } from '@/services/catalogTypes'

const props = defineProps<{
  gameTypes: GameTypeInfo[]
  optionDescriptions: OptionDescriptions
  /** Why the game types could not be loaded, if they could not. */
  error?: string | null
}>()

const emit = defineEmits<{ (e: 'retry'): void }>()

const gameType = defineModel<string>('gameType', { required: true })
const upsideDown = defineModel<boolean>('upsideDown', { required: true })

const selectedInfo = computed(() => props.gameTypes.find((gt) => gt.id === gameType.value))
</script>

<template>
  <section
    class="card variant-card"
    aria-labelledby="setup-variant-heading"
  >
    <h2 id="setup-variant-heading">
      Variant
    </h2>
    <div
      v-if="gameTypes.length"
      class="game-type-picker"
      role="radiogroup"
      aria-labelledby="setup-variant-heading"
    >
      <label
        v-for="gt in gameTypes"
        :key="gt.id"
        :class="{ active: gameType === gt.id }"
      >
        <input
          v-model="gameType"
          type="radio"
          name="setup-game-type"
          :value="gt.id"
          :aria-describedby="gameType === gt.id && selectedInfo?.description ? 'setup-variant-desc' : undefined"
        >
        {{ gt.name }}
      </label>
    </div>
    <div
      v-else-if="error"
      class="load-error"
      role="alert"
    >
      <p>The variants could not be loaded: {{ error }}</p>
      <button
        type="button"
        @click="emit('retry')"
      >
        Retry
      </button>
    </div>
    <p
      v-else
      class="loading"
      role="status"
    >
      Loading variants…
    </p>
    <p
      v-if="selectedInfo?.description"
      id="setup-variant-desc"
      class="description"
      aria-live="polite"
    >
      {{ selectedInfo.description }}
    </p>

    <div class="option">
      <label class="checkbox-label">
        <input
          v-model="upsideDown"
          type="checkbox"
          :aria-describedby="optionDescriptions.upside_down ? 'setup-upside-down-desc' : undefined"
        >
        Upside-down chess
      </label>
      <p
        v-if="optionDescriptions.upside_down"
        id="setup-upside-down-desc"
        class="description small"
      >
        {{ optionDescriptions.upside_down }}
      </p>
    </div>
  </section>
</template>

<style scoped src="./setupCard.css"></style>

<style scoped>
/* Variant pills */
.game-type-picker {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.game-type-picker label {
  padding: 5px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--surface);
  cursor: pointer;
  font-size: 14px;
  color: var(--text-h);
  transition: background-color 0.12s, border-color 0.12s;
}
.game-type-picker label:hover {
  border-color: var(--accent-border);
}
.game-type-picker label.active {
  border-color: var(--accent);
  font-weight: 600;
  color: var(--accent);
  background: var(--accent-bg);
}
.game-type-picker label:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.game-type-picker input[type=radio] {
  /* Visually hidden but still keyboard-focusable. */
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}
.option {
  border-top: 1px solid var(--border);
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-h);
  cursor: pointer;
}
</style>
