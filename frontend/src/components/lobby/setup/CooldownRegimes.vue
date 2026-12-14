<!--
  CooldownRegimes — the play style the current cooldowns lead to, as a row of
  badges (see ./regimes.ts for the regions). Each badge reveals its
  explanation on mouse hover or keyboard focus (and hides it again when the
  pointer or focus leaves); a click or tap pins it open until it is clicked
  again, Escape is pressed, or the user clicks elsewhere. One explanation is
  shown at a time, below the row.

  The explanation is the badge's accessible description, so screen readers
  read it on focus without opening anything.
-->

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { MUTED_NOTE, type Regime } from './regimes'

const props = defineProps<{ regimes: Regime[] }>()

const root = ref<HTMLElement | null>(null)
/** Key of the badge whose explanation is shown, if any. */
const openKey = ref<string | null>(null)
/** Whether it was opened by a click or tap (stays open when the pointer leaves). */
const pinned = ref(false)

const keyOf = (r: Regime) => `${r.dimension}-${r.id}`
const infoId = (r: Regime) => `setup-regime-info-${keyOf(r)}`

function open(key: string, pin: boolean) {
  openKey.value = key
  pinned.value = pin
}
function close() {
  openKey.value = null
  pinned.value = false
}

// Touch pointers fire enter/leave around a tap; only a mouse hovers.
function onEnter(key: string, event: PointerEvent) {
  if (event.pointerType === 'mouse' && !pinned.value) open(key, false)
}
function onLeave(key: string, event: PointerEvent) {
  if (event.pointerType === 'mouse' && !pinned.value && openKey.value === key) close()
}
function onFocus(key: string) {
  if (openKey.value !== key) open(key, false)
}
function onBlur(key: string) {
  if (openKey.value === key) close()
}
function onClick(key: string) {
  if (openKey.value === key && pinned.value) close()
  else open(key, true)
}

function onDocumentPointerDown(event: PointerEvent) {
  if (openKey.value && !root.value?.contains(event.target as Node)) close()
}
onMounted(() => document.addEventListener('pointerdown', onDocumentPointerDown))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointerDown))

// A badge can disappear (or change region) while open: drop a stale key.
watch(() => props.regimes, (list) => {
  if (openKey.value && !list.some((r) => keyOf(r) === openKey.value)) close()
})
</script>

<template>
  <div
    v-if="regimes.length"
    ref="root"
    class="regimes"
  >
    <span
      id="setup-regimes-label"
      class="regimes-label"
    >Play style</span>
    <ul
      class="badges"
      aria-labelledby="setup-regimes-label"
    >
      <li
        v-for="r in regimes"
        :key="keyOf(r)"
      >
        <button
          type="button"
          class="badge"
          :class="[r.dimension, { muted: r.muted, open: openKey === keyOf(r) }]"
          :aria-expanded="openKey === keyOf(r)"
          :aria-describedby="infoId(r)"
          @pointerenter="onEnter(keyOf(r), $event)"
          @pointerleave="onLeave(keyOf(r), $event)"
          @focus="onFocus(keyOf(r))"
          @blur="onBlur(keyOf(r))"
          @click="onClick(keyOf(r))"
          @keydown.esc="close"
        >
          <span class="dim">{{ r.dimensionLabel }}</span>{{ " " }}
          <span class="val">{{ r.label }}</span>
        </button>
      </li>
    </ul>

    <!-- Keep focus on the badge when the text is clicked, so it stays open. -->
    <div
      v-for="r in regimes"
      v-show="openKey === keyOf(r)"
      :id="infoId(r)"
      :key="keyOf(r)"
      role="tooltip"
      class="info"
      @pointerdown.prevent
    >
      <p class="info-title">
        <span class="dim">{{ r.dimensionLabel }}</span> {{ r.label }}
      </p>
      <p>{{ r.info }}</p>
      <p
        v-if="r.muted"
        class="note"
      >
        {{ MUTED_NOTE }}
      </p>
      <p class="measure">
        {{ r.measure }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.regimes {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}
.regimes-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-h);
}
.badges {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.badge {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  padding: 3px 10px;
  font-size: 13px;
  line-height: 1.3;
  border-radius: 999px;
  border: 1px solid var(--accent-border);
  background: var(--accent-bg);
  color: var(--text-h);
  cursor: help;
}
.badge:active {
  transform: none;
}
.badge.pawns {
  border-color: var(--status-anti-border);
  background: var(--status-anti-bg);
}
.badge.muted {
  border-style: dashed;
  background: transparent;
  opacity: 0.75;
}
.badge.open {
  box-shadow: 0 0 0 2px var(--accent);
  opacity: 1;
}
.badge:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.dim {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text);
}
.val {
  font-weight: 600;
}

.info {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 10;
  width: min(100%, 30rem);
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow);
  font-size: 13px;
  line-height: 1.45;
  color: var(--text-h);
}
.info p {
  margin: 0;
}
.info p + p {
  margin-top: 6px;
}
.info-title {
  font-weight: 700;
}
.note {
  font-style: italic;
  color: var(--text);
}
.measure {
  font-size: 12px;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
</style>
