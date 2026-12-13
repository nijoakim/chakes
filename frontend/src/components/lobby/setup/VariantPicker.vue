<!--
  VariantPicker — the game type as a row of round tiles, drawn like the
  cooldown dials (a board-square face with the variant's signature piece, the
  name underneath), with the selected variant's rules summary below. A radio
  group under the hood, so arrow keys move between variants. Shows a loading
  note, or an error with a retry button, while the list of game types is not
  available. The heading carries the way into the variant editor.

  The upside-down option sits at the end of the row as a round ↑↓ toggle, set
  apart in a soft panel like the base cooldown dial. Pressing it flips the
  variant badges over (and the starting position preview with them), so the
  setting reads at a glance; its rules text shows while it is on.
-->

<script setup lang="ts">
import { computed } from 'vue'
import type { GameTypeInfo } from '@/services/catalogTypes'
import PieceSprite from '@/components/chakes/PieceSprite.vue'
import { variantEmblem } from './pieces'

const props = defineProps<{
  gameTypes: GameTypeInfo[]
  /** Why the game types could not be loaded, if they could not. */
  error?: string | null
  /** Rules text for the upside-down option. */
  upsideDownDescription?: string
}>()

const emit = defineEmits<{
  (e: 'retry'): void
  (e: 'open-editor'): void
}>()

const gameType = defineModel<string>('gameType', { required: true })
const upsideDown = defineModel<boolean>('upsideDown', { required: true })

const selectedInfo = computed(() => props.gameTypes.find((gt) => gt.id === gameType.value))
</script>

<template>
  <section
    class="card variant-card"
    aria-labelledby="setup-variant-heading"
  >
    <div class="card-head">
      <h2 id="setup-variant-heading">
        Variant
      </h2>
      <button
        type="button"
        class="head-btn editor-btn"
        title="Design your own board and starting position"
        @click="emit('open-editor')"
      >
        Variant editor
      </button>
    </div>

    <div
      class="picker"
      :class="{ flipped: upsideDown }"
    >
      <div
        v-if="gameTypes.length"
        class="tiles"
        role="radiogroup"
        aria-labelledby="setup-variant-heading"
      >
        <label
          v-for="(gt, i) in gameTypes"
          :key="gt.id"
          class="tile"
          :class="{ active: gameType === gt.id }"
          :style="{ '--i': i }"
        >
          <input
            v-model="gameType"
            type="radio"
            name="setup-game-type"
            :value="gt.id"
            :aria-describedby="gameType === gt.id && selectedInfo?.description ? 'setup-variant-desc' : undefined"
          >
          <span
            class="ring"
            aria-hidden="true"
          >
            <span
              class="face"
              :class="i % 2 === 0 ? 'light' : 'dark'"
            >
              <PieceSprite
                v-if="variantEmblem(gt.id)"
                :name="variantEmblem(gt.id)!"
                color="white"
                decorative
              />
              <svg
                v-else
                viewBox="0 0 24 24"
                class="shuffle"
              >
                <path d="M3 7h3.5c4.5 0 6.5 10 11 10H21M3 17h3.5c1.8 0 3.2-1.6 4.3-3.6M13.2 9.6C14.3 8.1 15.6 7 17.5 7H21M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5" />
              </svg>
            </span>
          </span>
          <span class="name">{{ gt.name }}</span>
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

      <button
        type="button"
        class="flip-btn"
        :aria-pressed="upsideDown"
        :aria-describedby="upsideDown && upsideDownDescription ? 'setup-upside-down-desc' : undefined"
        :title="upsideDownDescription"
        @click="upsideDown = !upsideDown"
      >
        <span
          class="ring"
          aria-hidden="true"
        >
          <span class="face">
            <svg
              viewBox="0 0 24 24"
              class="arrows"
            >
              <path d="M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4" />
            </svg>
          </span>
        </span>
        <span class="name">Upside-down</span>
      </button>
    </div>

    <p
      v-if="selectedInfo?.description"
      id="setup-variant-desc"
      class="description"
      aria-live="polite"
    >
      {{ selectedInfo.description }}
    </p>
    <p
      v-if="upsideDown && upsideDownDescription"
      id="setup-upside-down-desc"
      class="description flip-desc"
    >
      <span
        class="flip-mark"
        aria-hidden="true"
      >⇅</span>
      {{ upsideDownDescription }}
    </p>
  </section>
</template>

<style scoped src="./setupCard.css"></style>

<style scoped>
/* Variant tiles, then the upside-down toggle. */
.picker {
  display: flex;
  align-items: stretch;
  gap: 8px;
}
.picker > .load-error,
.picker > .loading {
  flex: 1;
  align-self: center;
}

/* Tiles: one row; scrolls sideways if there are more variants than fit. */
.tiles {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(84px, 1fr);
  gap: 4px;
  margin: 0 -4px;
  padding: 4px;
  overflow-x: auto;
  scroll-snap-type: x proximity;
  scrollbar-width: thin;
}
.tile {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px 2px 4px;
  border-radius: calc(var(--radius) + 6px);
  cursor: pointer;
  scroll-snap-align: start;
  -webkit-tap-highlight-color: transparent;
}
.tile input[type=radio] {
  /* Visually hidden but still keyboard-focusable. */
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}

/* Ring + face: the cooldown dial's look. The selected variant's ring fills. */
.ring {
  box-sizing: border-box;
  width: 64px;
  height: 64px;
  padding: 5px;
  border-radius: 50%;
  background: var(--border);
  transition: transform 0.12s, background-color 0.12s;
}
.tile:hover .ring {
  transform: scale(1.04);
}
.active .ring {
  background: var(--accent);
}
.tile:has(input:focus-visible) .ring {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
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
.face :deep(.piece-img) {
  width: 78%;
  height: 78%;
}
.shuffle {
  width: 56%;
  height: 56%;
  fill: none;
  stroke: #fff;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  filter: drop-shadow(0 1px 0 rgba(0, 0, 0, 0.35));
}
.face.light .shuffle {
  stroke: #222;
  filter: none;
}

/* Upside-down: the variant faces flip over, one after another. */
.tile .face {
  transition: transform 0.5s cubic-bezier(0.5, 0, 0.3, 1.25);
  transition-delay: calc(var(--i, 0) * 50ms);
}
.flipped .tile .face {
  transform: perspective(200px) rotateX(180deg);
}

/* The toggle: a dial-like round button in a soft panel, like the base dial. */
.flip-btn {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  margin: 4px 0;
  padding: 6px 10px 4px;
  border: none;
  border-radius: calc(var(--radius) + 6px);
  background: var(--code-bg);
  -webkit-tap-highlight-color: transparent;
}
.flip-btn:hover {
  background: var(--code-bg);
}
.flip-btn:hover .ring {
  transform: scale(1.04);
}
.flip-btn:active {
  transform: none;
}
.flip-btn:focus-visible {
  outline: none;
}
.flip-btn:focus-visible .ring {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.flip-btn[aria-pressed='true'] .ring {
  background: var(--accent);
}
.flip-btn .face {
  background: var(--surface);
  box-shadow: inset 0 0 0 2px var(--code-bg);
}
.arrows {
  width: 54%;
  height: 54%;
  fill: none;
  stroke: var(--text-h);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.5s cubic-bezier(0.5, 0, 0.3, 1.25);
}
.flip-btn[aria-pressed='true'] .arrows {
  transform: rotate(180deg);
}
.flip-btn[aria-pressed='true'] .name {
  color: var(--text-h);
}
.flip-mark {
  font-weight: 700;
  color: var(--accent);
  margin-right: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .tile .face,
  .arrows {
    transition: none;
  }
}

.name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
  text-align: center;
  color: var(--text);
}
.active .name {
  color: var(--text-h);
}

@media (max-width: 860px) {
  /* Phones: the toggle becomes a full-width row under the tiles, like the
     base cooldown dial above the pieces. */
  .picker {
    flex-direction: column;
    gap: 4px;
  }
  .flip-btn {
    flex-direction: row;
    justify-content: center;
    gap: 12px;
    margin: 0;
    padding: 6px 12px;
  }
  .flip-btn .ring {
    width: 40px;
    height: 40px;
    padding: 3px;
  }
  .flip-btn .name {
    font-size: 14px;
  }
  .tiles {
    grid-auto-columns: minmax(60px, 1fr);
    gap: 0;
  }
  .ring {
    width: 52px;
    height: 52px;
    padding: 4px;
  }
  .name {
    font-size: 12px;
  }
}
</style>
