<!--
  CooldownEditor — the base cooldown and a table of the variant's pieces with
  their own cooldowns (an offset from the base; see ./cooldowns.ts). Selecting
  a piece emits `select-piece` for the movement guide.

  Typed values are validated as you type (finite, 0..MAX_COOLDOWN seconds):
  valid ones apply at once, invalid ones stay in the field with an inline
  message and set the `hasErrors` model so the parent can block Start.
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PieceDef } from '@/services/types'
import BoardSquare from '@/components/board/BoardSquare.vue'
import PieceSprite from '@/components/chakes/PieceSprite.vue'
import { isFairy } from './pieces'
import {
  MAX_COOLDOWN, adjustBase, concreteCooldown, defaultState, formatOffset, isDefaultState, isOverride,
  parseCooldownInput, withPieceCooldown, withPieceReset, type CooldownOffsets, type CooldownState,
} from './cooldowns'

const props = defineProps<{
  /** The selected variant's pieces (sorted). May be a previous variant's while `loading`. */
  pieceDefs: PieceDef[]
  loading?: boolean
  /** Why the pieces could not be loaded, if they could not. */
  error?: string | null
  /** Rules text for cooldowns. */
  description?: string
  /** Piece currently shown in the movement guide. */
  selectedPiece?: string | null
}>()

const emit = defineEmits<{
  (e: 'select-piece', name: string): void
  (e: 'retry'): void
}>()

const base = defineModel<number>('base', { required: true })
const offsets = defineModel<CooldownOffsets>('offsets', { required: true })
/** True while any field holds an invalid value. */
const hasErrors = defineModel<boolean>('hasErrors', { default: false })

const state = computed<CooldownState>(() => ({ base: base.value, offsets: offsets.value }))

/** Text the user typed that is not normalised yet, with its validation error. */
interface Draft { raw: string; error: string | null }
const drafts = ref<Record<string, Draft>>({})

watch(drafts, (d) => {
  hasErrors.value = Object.values(d).some((x) => x.error !== null)
}, { deep: true, immediate: true })

// Drop drafts of pieces that are no longer listed.
watch(() => props.pieceDefs, (defs) => {
  const names = new Set(defs.map((p) => p.name))
  drafts.value = Object.fromEntries(Object.entries(drafts.value).filter(([name]) => names.has(name)))
})

function concrete(name: string): number {
  return concreteCooldown(state.value, name)
}

function displayValue(name: string): string | number {
  return drafts.value[name]?.raw ?? concrete(name)
}

function onInput(name: string, event: Event) {
  const raw = (event.target as HTMLInputElement).value
  const parsed = parseCooldownInput(raw)
  if (parsed.ok) {
    offsets.value = withPieceCooldown(state.value, name, parsed.value)
    drafts.value[name] = { raw, error: null }
  } else {
    drafts.value[name] = { raw, error: parsed.message }
  }
}

function onChange(name: string, event: Event) {
  if (drafts.value[name]?.error) return // keep the invalid text and its message
  delete drafts.value[name]
  // Show the value actually in effect (e.g. rounded).
  ;(event.target as HTMLInputElement).value = String(concrete(name))
}

/** Forget the typed text of fields whose value was valid (and is applied), so they show the value in effect. */
function settleValidDrafts() {
  drafts.value = Object.fromEntries(Object.entries(drafts.value).filter(([, d]) => d.error !== null))
}

function resetPiece(name: string) {
  settleValidDrafts()
  delete drafts.value[name]
  offsets.value = withPieceReset(offsets.value, name)
}

function stepBase(delta: number) {
  settleValidDrafts()
  base.value = adjustBase(base.value, delta)
}

/** Engine defaults: base = their average, each piece offset to its own default. */
function resetAll() {
  drafts.value = {}
  const next = defaultState(props.pieceDefs)
  base.value = next.base
  offsets.value = next.offsets
}

const isDefault = computed(() => isDefaultState(state.value, props.pieceDefs) && !hasErrors.value)
const errorId = (name: string) => `setup-cooldown-error-${name.replace(/\W+/g, '-')}`
</script>

<template>
  <section
    class="card cooldown-card"
    aria-labelledby="setup-cooldown-heading"
  >
    <div class="card-head">
      <h2 id="setup-cooldown-heading">
        Cooldowns
      </h2>
      <button
        type="button"
        class="reset-btn"
        :disabled="isDefault || loading || !!error"
        @click="resetAll"
      >
        Reset cooldowns
      </button>
    </div>
    <p
      v-if="description"
      class="description small"
    >
      {{ description }}
    </p>
    <div class="base-row">
      <div
        class="cooldown-all"
        role="group"
        aria-label="Base cooldown"
      >
        <button
          type="button"
          class="step-btn"
          aria-label="Decrease base cooldown"
          :disabled="base <= 0"
          @click="stepBase(-1)"
        >
          −
        </button>
        <span
          class="cooldown-value"
          aria-live="polite"
        >Base cooldown: <strong>{{ base }}s</strong></span>
        <button
          type="button"
          class="step-btn"
          aria-label="Increase base cooldown"
          :disabled="base >= MAX_COOLDOWN"
          @click="stepBase(1)"
        >
          +
        </button>
      </div>
      <p class="hint">
        Pieces follow the base unless you set their own value below.
      </p>
    </div>

    <div
      v-if="error"
      class="load-error"
      role="alert"
    >
      <p>The pieces of this variant could not be loaded: {{ error }}</p>
      <button
        type="button"
        @click="emit('retry')"
      >
        Retry
      </button>
    </div>
    <p
      v-else-if="loading && !pieceDefs.length"
      class="loading"
      role="status"
    >
      Loading pieces…
    </p>
    <table
      v-else
      class="cooldown-table"
      :class="{ stale: loading }"
      :aria-busy="loading"
      aria-labelledby="setup-cooldown-heading"
    >
      <thead>
        <tr>
          <th scope="col">
            Piece <span class="th-hint">· select to see moves</span>
          </th>
          <th scope="col">
            Cooldown
          </th>
          <th scope="col">
            <span class="visually-hidden">Override</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="p in pieceDefs"
          :key="p.name"
          :class="{ override: isOverride(offsets, p.name), selected: selectedPiece === p.name, invalid: !!drafts[p.name]?.error }"
        >
          <td>
            <button
              type="button"
              class="piece-btn"
              :aria-pressed="selectedPiece === p.name"
              :title="`Show how the ${p.name} moves`"
              @click="emit('select-piece', p.name)"
            >
              <span
                class="piece-preview-pair"
                aria-hidden="true"
              >
                <BoardSquare
                  class="piece-preview"
                  light
                >
                  <PieceSprite
                    :name="p.name"
                    color="white"
                  />
                </BoardSquare>
                <BoardSquare
                  class="piece-preview"
                  :light="false"
                >
                  <PieceSprite
                    :name="p.name"
                    color="black"
                  />
                </BoardSquare>
              </span>
              <span class="piece-name">{{ p.name }}</span>
              <span
                v-if="isFairy(p.name)"
                class="fairy-tag"
              >fairy</span>
            </button>
          </td>
          <td>
            <span class="cooldown-input">
              <input
                type="number"
                min="0"
                :max="MAX_COOLDOWN"
                step="1"
                inputmode="numeric"
                :aria-label="`${p.name} cooldown in seconds`"
                :aria-invalid="!!drafts[p.name]?.error"
                :aria-describedby="drafts[p.name]?.error ? errorId(p.name) : undefined"
                :value="displayValue(p.name)"
                @input="onInput(p.name, $event)"
                @change="onChange(p.name, $event)"
              >
              <span aria-hidden="true">s</span>
            </span>
            <span
              v-if="drafts[p.name]?.error"
              :id="errorId(p.name)"
              class="field-error"
              role="alert"
            >{{ drafts[p.name]!.error }}</span>
          </td>
          <td class="override-cell">
            <template v-if="isOverride(offsets, p.name)">
              <span
                class="offset-badge"
                :title="`${formatOffset(state, p.name)}s compared to the base cooldown`"
              >{{ formatOffset(state, p.name) }}</span>
              <button
                type="button"
                class="icon-btn"
                :aria-label="`Reset ${p.name} to the base cooldown`"
                :title="`Reset ${p.name} to the base cooldown`"
                @click="resetPiece(p.name)"
              >
                ↺
              </button>
            </template>
            <span
              v-else
              class="base-tag"
            >base</span>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped src="./setupCard.css"></style>

<style scoped>
.base-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.base-row .hint {
  flex: 1 1 14em;
}
.reset-btn {
  font-size: 13px;
  padding: 4px 10px;
}
.cooldown-all {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 4px;
  font-size: 14px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 4px);
  background: var(--code-bg);
}
.cooldown-value {
  min-width: 9.5em;
  text-align: center;
  color: var(--text);
}
.cooldown-value strong {
  color: var(--text-h);
  font-variant-numeric: tabular-nums;
}
.step-btn {
  width: 30px;
  height: 30px;
  padding: 0;
  font-size: 18px;
  line-height: 1;
}
.cooldown-table {
  border-collapse: collapse;
  font-size: 14px;
  width: 100%;
  transition: opacity 0.12s;
}
.cooldown-table.stale {
  opacity: 0.55;
}
.cooldown-table th {
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text);
  text-align: left;
}
.th-hint {
  text-transform: none;
  letter-spacing: 0;
  font-weight: 400;
}
.cooldown-table th,
.cooldown-table td {
  padding: 2px 6px;
  border-bottom: 1px solid var(--border);
}
.cooldown-table td {
  color: var(--text-h);
}
.cooldown-table tr.selected td {
  background: var(--accent-bg);
}
.cooldown-table tr.selected td:first-child {
  box-shadow: inset 3px 0 0 var(--accent);
}
.piece-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 1px 4px;
  border: none;
  background: transparent;
  font-weight: 500;
  text-align: left;
}
.piece-btn:hover {
  background: transparent;
}
.piece-btn[aria-pressed='true'] {
  color: var(--accent);
  font-weight: 600;
}
.piece-preview-pair {
  display: flex;
  gap: 2px;
  align-items: center;
}
.piece-preview {
  --sq: 24px;
  border-radius: 2px;
}
.fairy-tag,
.base-tag,
.offset-badge {
  font-size: 11px;
  line-height: 1.5;
  padding: 0 6px;
  border-radius: 999px;
  white-space: nowrap;
}
.fairy-tag {
  border: 1px solid var(--accent-border);
  color: var(--accent);
  font-weight: 600;
}
.base-tag {
  color: var(--text);
  opacity: 0.7;
}
.cooldown-input {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text);
}
.cooldown-table input[type=number] {
  width: 60px;
  padding: 2px 8px;
  line-height: 1.3;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
tr.override input[type=number] {
  border-color: var(--accent);
  background: var(--accent-bg);
  font-weight: 700;
}
tr.invalid input[type=number] {
  border-color: var(--status-check-fg);
  background: var(--status-check-bg);
}
.field-error {
  display: block;
  font-size: 12px;
  line-height: 1.3;
  color: var(--status-check-fg);
}
.override-cell {
  white-space: nowrap;
  width: 74px;
  text-align: right;
}
.offset-badge {
  background: var(--accent);
  color: var(--accent-fg);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.icon-btn {
  margin-left: 4px;
  width: 26px;
  height: 26px;
  padding: 0;
  font-size: 15px;
  line-height: 1;
}

@media (max-width: 860px) {
  .th-hint {
    display: none;
  }
}
</style>
