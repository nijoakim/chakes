<!--
  CooldownDials — the per-piece cooldown editor in game setup.

  A row of round timers. The first is the base cooldown, which you set in
  seconds; every piece after it is edited as an offset from that base (+2s,
  −1s) and shows the resulting effective cooldown. Offsets are what's stored,
  so changing the base keeps them and shifts every piece's effective cooldown.

  Each ring's arc is the effective cooldown on a shared scale; on piece rings a
  small tick marks where the base sits, so the gap between arc end and tick is
  the offset.
-->

<script setup lang="ts">
import { computed } from 'vue'
import type { PieceDef } from '@/services/types'
import PieceSprite from '@/components/chakes/PieceSprite.vue'

const props = defineProps<{
  pieces: PieceDef[]
  /** Effective cooldown per piece, in whole seconds. */
  values: Record<string, number>
  /** Seconds added to the base, per piece. */
  offsets: Record<string, number>
  base: number
  max: number
  selected: string | null
  isFairy: (name: string) => boolean
}>()

const emit = defineEmits<{
  (e: 'set-offset', name: string, offset: number): void
  (e: 'set-base', value: number): void
  (e: 'reset', name: string): void
  (e: 'select', name: string): void
}>()

function value(name: string): number {
  return props.values[name] ?? props.base
}
function offset(name: string): number {
  return props.offsets[name] ?? 0
}

// --- Formatting & parsing -------------------------------------------------

function formatOffset(o: number): string {
  if (o === 0) return '±0s'
  return o > 0 ? `+${o}s` : `−${-o}s`
}

/** Parse "+2", "-1s", "−3", "2" … to whole seconds; null if not a number. */
function parseSeconds(text: string): number | null {
  const t = text.trim().replace(/[\s±]/g, '').replace(/[−–]/g, '-').replace(/s$/i, '')
  const n = Number(t)
  return t === '' || !Number.isFinite(n) ? null : Math.round(n)
}

function onEditOffset(name: string, event: Event) {
  const input = event.target as HTMLInputElement
  const n = parseSeconds(input.value)
  // Keep the effective cooldown within [0, max] for the current base.
  const o = n === null ? offset(name) : Math.min(props.max - props.base, Math.max(-props.base, n))
  if (n !== null) emit('set-offset', name, o)
  // Normalise what's shown (e.g. "2" → "+2s"); Vue won't re-render if the
  // value didn't change.
  input.value = formatOffset(o)
}

function onEditBase(event: Event) {
  const input = event.target as HTMLInputElement
  const n = parseSeconds(input.value)
  const b = n === null ? props.base : Math.min(props.max, Math.max(0, n))
  if (n !== null) emit('set-base', b)
  input.value = `${b}s`
}

function selectAll(event: Event) {
  (event.target as HTMLInputElement).select()
}
function blurOnEnter(event: KeyboardEvent) {
  (event.target as HTMLInputElement).blur()
}

// --- Ring -----------------------------------------------------------------

/** The ring's full turn: at least 10s, else the longest cooldown shown. */
const scale = computed(() =>
  Math.max(10, props.base, ...props.pieces.map((p) => value(p.name)))
)
const baseFrac = computed(() => Math.min(1, props.base / scale.value))
function frac(name: string): number {
  return Math.min(1, value(name) / scale.value)
}

/** Base + pieces: one row up to 7, else two balanced rows. */
const cols = computed(() => {
  const n = props.pieces.length + 1
  return n <= 7 ? n : Math.ceil(n / 2)
})
</script>

<template>
  <ul
    class="dials"
    :style="{ '--cols': cols, '--base-frac': baseFrac }"
  >
    <!-- Base cooldown -->
    <li class="dial base">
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

      <output
        class="effective"
        :aria-label="`Base cooldown: ${base} seconds`"
      >
        {{ base }}<span class="unit">s</span>
      </output>

      <div
        class="adjuster"
        role="group"
        aria-label="Base cooldown in seconds"
      >
        <button
          class="step"
          aria-label="Decrease base cooldown"
          :disabled="base <= 0"
          @click="emit('set-base', base - 1)"
        >
          −
        </button>
        <input
          type="text"
          inputmode="numeric"
          autocomplete="off"
          spellcheck="false"
          aria-label="Base cooldown in seconds"
          :value="`${base}s`"
          @focus="selectAll"
          @change="onEditBase"
          @keydown.enter="blurOnEnter"
        >
        <button
          class="step"
          aria-label="Increase base cooldown"
          :disabled="base >= max"
          @click="emit('set-base', base + 1)"
        >
          +
        </button>
      </div>

      <div class="label">
        <span class="name">Base</span>
      </div>
    </li>

    <!-- Pieces: offset from the base -->
    <li
      v-for="(p, i) in pieces"
      :key="p.name"
      class="dial"
      :class="{ custom: offset(p.name) !== 0, selected: selected === p.name }"
    >
      <button
        class="ring"
        :style="{ '--frac': frac(p.name) }"
        :aria-pressed="selected === p.name"
        :title="`Show how the ${p.name} moves`"
        :aria-label="`${p.name}: show how it moves`"
        @click="emit('select', p.name)"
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

      <output
        class="effective"
        :aria-label="`${p.name} cooldown: ${value(p.name)} seconds`"
      >
        {{ value(p.name) }}<span class="unit">s</span>
      </output>

      <div
        class="adjuster"
        role="group"
        :aria-label="`${p.name} offset from the base cooldown`"
      >
        <button
          class="step"
          :aria-label="`Decrease ${p.name} offset`"
          :disabled="value(p.name) <= 0"
          @click="emit('set-offset', p.name, offset(p.name) - 1)"
        >
          −
        </button>
        <input
          type="text"
          inputmode="numeric"
          autocomplete="off"
          spellcheck="false"
          :aria-label="`${p.name} offset from the base cooldown, in seconds`"
          :value="formatOffset(offset(p.name))"
          @focus="selectAll"
          @change="onEditOffset(p.name, $event)"
          @keydown.enter="blurOnEnter"
        >
        <button
          class="step"
          :aria-label="`Increase ${p.name} offset`"
          :disabled="value(p.name) >= max"
          @click="emit('set-offset', p.name, offset(p.name) + 1)"
        >
          +
        </button>
      </div>

      <div class="label">
        <span class="name">{{ p.name }}</span>
        <span
          v-if="isFairy(p.name)"
          class="fairy"
          title="Fairy piece"
        >✦</span>
        <button
          v-if="offset(p.name) !== 0"
          class="reset"
          :aria-label="`Reset ${p.name} to the base cooldown`"
          :title="`Reset ${p.name} to the base cooldown`"
          @click="emit('reset', p.name)"
        >
          ↺
        </button>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.dials {
  list-style: none;
  margin: 0;
  padding: 4px 0;
  display: grid;
  grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
  gap: 18px 4px;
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

/* Ring: effective cooldown arc, plus (on pieces) a tick where the base sits. */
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

/* Effective cooldown: the headline number. */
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
.dial:not(.custom, .base) .adjuster input {
  color: var(--text);
  font-weight: 600;
}

.label {
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
}
.name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.base .name,
.selected .name {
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
    justify-content: center;
    gap: 14px;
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
}
</style>
