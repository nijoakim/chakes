<!--
  CooldownEditor — the base cooldown and the variant's pieces as a row of
  round timers (see ./cooldowns.ts for the model). The first dial is the base,
  set in seconds; every piece after it is edited as an offset from the base
  (+2s, −1s) and shows the resulting cooldown as its headline number. Offsets
  are what's stored, so changing the base keeps them and shifts every piece.
  Selecting a piece emits `select-piece` for the movement guide.

  Each ring's arc is the cooldown on a shared scale; on piece rings a small
  tick marks the base, so the gap between arc end and tick is the offset.

  Typed values are validated as you type: valid ones apply at once, invalid
  ones stay in the field with an inline message and set the `hasErrors` model
  so the parent can block Start.
-->

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PieceDef } from '@/services/types'
import PieceSprite from '@/components/chakes/PieceSprite.vue'
import CooldownRegimes from './CooldownRegimes.vue'
import { cooldownRegimes } from './regimes'
import { isFairy } from './pieces'
import {
  MAX_COOLDOWN, adjustBase, concreteCooldown, defaultState, formatOffsetSeconds, isDefaultState, isOverride,
  parseCooldownInput, parseOffsetInput, resolveCooldowns, withPieceOffset, withPieceReset, type CooldownOffsets, type CooldownState,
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

// --- Drafts: typed text not normalised yet, with its validation error -------

/** Draft key of the base field; piece fields use the piece name. */
const BASE = ':base'

interface Draft { raw: string; error: string | null }
const drafts = ref<Record<string, Draft>>({})

watch(drafts, (d) => {
  hasErrors.value = Object.values(d).some((x) => x.error !== null)
}, { deep: true, immediate: true })

// Drop drafts of pieces that are no longer listed.
watch(() => props.pieceDefs, (defs) => {
  const keep = new Set([BASE, ...defs.map((p) => p.name)])
  drafts.value = Object.fromEntries(Object.entries(drafts.value).filter(([key]) => keep.has(key)))
})

/** Forget the typed text of fields whose value was valid (and is applied), so they show the value in effect. */
function settleValidDrafts() {
  drafts.value = Object.fromEntries(Object.entries(drafts.value).filter(([, d]) => d.error !== null))
}

function draftError(key: string): string | null {
  return drafts.value[key]?.error ?? null
}
const errorId = (key: string) => `setup-cooldown-error-${key.replace(/\W+/g, '-')}`

// --- Values -----------------------------------------------------------------

function concrete(name: string): number {
  return concreteCooldown(state.value, name)
}
function offset(name: string): number {
  return offsets.value[name] ?? 0
}

function baseText(): string {
  return drafts.value[BASE]?.raw ?? `${base.value}s`
}
function offsetText(name: string): string {
  return drafts.value[name]?.raw ?? formatOffsetSeconds(offset(name))
}

// --- Editing ----------------------------------------------------------------

function onBaseInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  const parsed = parseCooldownInput(raw)
  if (parsed.ok) base.value = parsed.value
  drafts.value[BASE] = { raw, error: parsed.ok ? null : parsed.message }
}

function onOffsetInput(name: string, event: Event) {
  const raw = (event.target as HTMLInputElement).value
  const parsed = parseOffsetInput(raw, base.value)
  if (parsed.ok) offsets.value = withPieceOffset(offsets.value, name, parsed.value)
  drafts.value[name] = { raw, error: parsed.ok ? null : parsed.message }
}

/** On commit, show the normalised value in effect ("2" → "+2s"), unless invalid. */
function onCommit(key: string, event: Event) {
  if (drafts.value[key]?.error) return // keep the invalid text and its message
  delete drafts.value[key]
  ;(event.target as HTMLInputElement).value = key === BASE ? `${base.value}s` : formatOffsetSeconds(offset(key))
}

function stepBase(delta: number) {
  settleValidDrafts()
  delete drafts.value[BASE]
  base.value = adjustBase(base.value, delta)
}

function stepOffset(name: string, delta: number) {
  settleValidDrafts()
  delete drafts.value[name]
  offsets.value = withPieceOffset(offsets.value, name, offset(name) + delta)
}

function resetPiece(name: string) {
  settleValidDrafts()
  delete drafts.value[name]
  offsets.value = withPieceReset(offsets.value, name)
}

/** Engine defaults: base = their average, each piece offset to its own default. */
function resetAll() {
  drafts.value = {}
  const next = defaultState(props.pieceDefs)
  base.value = next.base
  offsets.value = next.offsets
}

/** Named regions of play the cooldowns in effect fall into (pace, king, pieces, pawns). */
const regimes = computed(() => cooldownRegimes(resolveCooldowns(state.value, props.pieceDefs)))

const isDefault = computed(() => isDefaultState(state.value, props.pieceDefs) && !hasErrors.value)

function selectAll(event: Event) {
  (event.target as HTMLInputElement).select()
}
function blurOnEnter(event: KeyboardEvent) {
  (event.target as HTMLInputElement).blur()
}

// --- Rings & layout ---------------------------------------------------------

/** The ring's full turn: at least 10s, else the longest cooldown shown. */
const scale = computed(() =>
  Math.max(10, base.value, ...props.pieceDefs.map((p) => concrete(p.name)))
)
const baseFrac = computed(() => Math.min(1, base.value / scale.value))
function frac(name: string): number {
  return Math.min(1, concrete(name) / scale.value)
}

/** Base + pieces: one row up to 7, else two balanced rows. */
const cols = computed(() => {
  const n = props.pieceDefs.length + 1
  return n <= 7 ? n : Math.ceil(n / 2)
})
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
        class="head-btn reset-btn"
        :disabled="isDefault || loading || !!error"
        @click="resetAll"
      >
        Reset cooldowns
      </button>
    </div>
    <p
      v-if="description"
      class="description"
    >
      {{ description }}
    </p>
    <p class="hint">
      Set the base, then nudge individual pieces up or down from it. Tap a piece to see how it moves.
    </p>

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
    <template v-else>
      <ul
        class="dials"
        :class="{ stale: loading }"
        :aria-busy="loading"
        aria-labelledby="setup-cooldown-heading"
        :style="{ '--cols': cols, '--base-frac': baseFrac }"
      >
        <!-- Base cooldown -->
        <li
          class="dial base"
          :class="{ invalid: !!draftError(BASE) }"
        >
          <div
            class="ring"
            :style="{ '--frac': baseFrac }"
            aria-hidden="true"
          >
            <span class="face">
              <svg
                viewBox="0 0 24 24"
                class="stopwatch"
              >
                <circle
                  cx="12"
                  cy="13.5"
                  r="7.5"
                />
                <path d="M12 13.5V9.5M10 3h4M12 3v3M18.5 6.5l1.3-1.3" />
              </svg>
            </span>
          </div>

          <span
            class="effective"
            aria-live="polite"
          >{{ base }}<span class="unit">s</span><span class="visually-hidden">{{ ' base cooldown' }}</span></span>

          <div
            class="adjuster"
            role="group"
            aria-label="Base cooldown"
          >
            <button
              type="button"
              class="step"
              aria-label="Decrease base cooldown"
              :disabled="base <= 0"
              @click="stepBase(-1)"
            >
              −
            </button>
            <input
              type="text"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
              aria-label="Base cooldown in seconds"
              :aria-invalid="!!draftError(BASE)"
              :aria-describedby="draftError(BASE) ? errorId(BASE) : undefined"
              :value="baseText()"
              @focus="selectAll"
              @input="onBaseInput"
              @change="onCommit(BASE, $event)"
              @keydown.enter="blurOnEnter"
            >
            <button
              type="button"
              class="step"
              aria-label="Increase base cooldown"
              :disabled="base >= MAX_COOLDOWN"
              @click="stepBase(1)"
            >
              +
            </button>
          </div>
          <span
            v-if="draftError(BASE)"
            :id="errorId(BASE)"
            class="field-error"
            role="alert"
          >{{ draftError(BASE) }}</span>

          <div class="label">
            <span class="name">Base</span>
          </div>
        </li>

        <!-- Pieces: offset from the base -->
        <li
          v-for="(p, i) in pieceDefs"
          :key="p.name"
          class="dial"
          :class="{ custom: isOverride(offsets, p.name), selected: selectedPiece === p.name, invalid: !!draftError(p.name) }"
        >
          <button
            type="button"
            class="ring piece-btn"
            :style="{ '--frac': frac(p.name) }"
            :aria-pressed="selectedPiece === p.name"
            :title="`Show how the ${p.name} moves`"
            :aria-label="`${p.name}: show how it moves`"
            @click="emit('select-piece', p.name)"
          >
            <span
              class="face"
              :class="i % 2 === 0 ? 'light' : 'dark'"
            >
              <PieceSprite
                :name="p.name"
                color="white"
              />
            </span>
          </button>

          <span class="effective">{{ concrete(p.name) }}<span class="unit">s</span><span class="visually-hidden">{{ ` ${p.name} cooldown` }}</span></span>

          <div
            class="adjuster"
            role="group"
            :aria-label="`${p.name} offset from the base cooldown`"
          >
            <button
              type="button"
              class="step"
              :aria-label="`Decrease ${p.name} offset`"
              :disabled="concrete(p.name) <= 0"
              @click="stepOffset(p.name, -1)"
            >
              −
            </button>
            <input
              type="text"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
              :aria-label="`${p.name} offset from the base cooldown, in seconds`"
              :aria-invalid="!!draftError(p.name)"
              :aria-describedby="draftError(p.name) ? errorId(p.name) : undefined"
              :value="offsetText(p.name)"
              @focus="selectAll"
              @input="onOffsetInput(p.name, $event)"
              @change="onCommit(p.name, $event)"
              @keydown.enter="blurOnEnter"
            >
            <button
              type="button"
              class="step"
              :aria-label="`Increase ${p.name} offset`"
              :disabled="concrete(p.name) >= MAX_COOLDOWN"
              @click="stepOffset(p.name, 1)"
            >
              +
            </button>
          </div>
          <span
            v-if="draftError(p.name)"
            :id="errorId(p.name)"
            class="field-error"
            role="alert"
          >{{ draftError(p.name) }}</span>

          <div class="label">
            <span class="piece-name">{{ p.name }}</span>
            <span
              v-if="isFairy(p.name)"
              class="fairy"
              title="Fairy piece"
            >✦</span>
            <button
              v-if="isOverride(offsets, p.name)"
              type="button"
              class="reset"
              :aria-label="`Reset ${p.name} to the base cooldown`"
              :title="`Reset ${p.name} to the base cooldown`"
              @click="resetPiece(p.name)"
            >
              ↺
            </button>
          </div>
        </li>
      </ul>
      <CooldownRegimes
        :regimes="regimes"
        :class="{ stale: loading }"
      />
    </template>
  </section>
</template>

<style scoped src="./setupCard.css"></style>

<style scoped>
.dials {
  list-style: none;
  margin: 0;
  padding: 4px 0;
  display: grid;
  grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
  gap: 18px 4px;
  transition: opacity 0.12s;
}
.dials.stale,
.stale {
  opacity: 0.55;
}
.dial {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  padding: 8px 0 4px;
  border-radius: calc(var(--radius) + 6px);
}

/* The base sits in a soft panel so it reads as "the one the others follow". */
.dial.base {
  background: var(--code-bg);
}

/* Ring: cooldown arc, plus (on pieces) a tick where the base sits. */
.ring {
  all: unset;
  box-sizing: border-box;
  width: 88px;
  height: 88px;
  padding: 7px;
  border-radius: 50%;
  cursor: pointer;
  --ring: var(--accent);
  --ring-track: var(--border);
  background:
    conic-gradient(
      from calc(var(--base-frac) * 1turn - 2deg),
      var(--text-h) 0 4deg,
      transparent 0
    ),
    conic-gradient(var(--ring) calc(var(--frac) * 1turn), var(--ring-track) 0);
  transition: transform 0.12s;
}
.base .ring {
  cursor: default;
  --ring: var(--text);
  --ring-track: var(--border-strong);
  background: conic-gradient(var(--ring) calc(var(--frac) * 1turn), var(--ring-track) 0);
}
.custom .ring {
  --ring: var(--board-cooldown-bar, #ffb02e);
}
.dial:not(.base) .ring:hover {
  transform: scale(1.04);
}
.ring:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.selected .ring {
  box-shadow: 0 0 0 3px var(--surface), 0 0 0 5px var(--text-h);
}
.face {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: inset 0 0 0 2px var(--surface);
}
.face.light { background: var(--board-light); }
.face.dark { background: var(--board-dark); }
.base .face {
  background: var(--surface);
  box-shadow: inset 0 0 0 2px var(--code-bg);
}
.face :deep(.piece-img) {
  width: 78%;
  height: 78%;
}
.stopwatch {
  width: 58%;
  height: 58%;
  fill: none;
  stroke: var(--text-h);
  stroke-width: 1.8;
  stroke-linecap: round;
}

/* Cooldown in effect: the headline number. */
.effective {
  margin-top: 6px;
  font-size: 26px;
  font-weight: 700;
  line-height: 1.1;
  color: var(--text-h);
  font-variant-numeric: tabular-nums;
}
.unit {
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
  margin-left: 1px;
}

/* Adjuster: one pill holding − [value] +, sized like body text. */
.adjuster {
  margin-top: 4px;
  display: flex;
  align-items: stretch;
  height: 30px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--surface);
  overflow: hidden;
}
.custom .adjuster {
  border-color: var(--board-cooldown-bar, #ffb02e);
  background: color-mix(in srgb, var(--board-cooldown-bar, #ffb02e) 14%, var(--surface));
}
.invalid .adjuster {
  border-color: var(--status-check-fg);
  background: var(--status-check-bg);
}
.adjuster:focus-within {
  box-shadow: 0 0 0 3px var(--focus-ring);
}
.step {
  width: 24px;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  font-size: 17px;
  line-height: 1;
  color: var(--text-h);
}
.step:hover:not(:disabled) {
  background: var(--surface-hover);
}
.step:active {
  transform: none;
}
.step:disabled {
  background: transparent;
  opacity: 0.3;
}
.adjuster input[type=text] {
  all: unset;
  width: 2.8em;
  text-align: center;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-h);
  font-variant-numeric: tabular-nums;
  cursor: text;
}
.dial:not(.custom, .base, .invalid) .adjuster input {
  color: var(--text);
  font-weight: 600;
}
.field-error {
  margin-top: 2px;
  max-width: 100%;
  font-size: 11px;
  line-height: 1.25;
  text-align: center;
  color: var(--status-check-fg);
}

.label {
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
}
.name,
.piece-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.base .name,
.selected .piece-name {
  color: var(--text-h);
}
.fairy {
  font-size: 11px;
  color: var(--accent);
}
.reset {
  width: 20px;
  height: 20px;
  padding: 0;
  font-size: 12px;
  line-height: 1;
  border-radius: 999px;
}

/* Phones: three pieces per row, with the base as a full-width row on top. */
@media (max-width: 860px) {
  .dials {
    grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  }
  .ring {
    width: 80px;
    height: 80px;
    padding: 6px;
  }
  .adjuster {
    height: 28px;
  }
  .adjuster input[type=text] {
    font-size: 14px;
  }
  .dial.base {
    grid-column: 1 / -1;
    flex-direction: row;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px 14px;
    padding: 8px 12px;
  }
  .base .ring {
    width: 60px;
    height: 60px;
    padding: 5px;
  }
  .base .label {
    order: -1;
    margin: 0;
  }
  .base .effective,
  .base .adjuster {
    margin: 0;
  }
  .base .field-error {
    flex-basis: 100%;
  }
}
</style>
