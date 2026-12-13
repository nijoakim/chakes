<script setup lang="ts">
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'

const props = defineProps<{ url: string }>()

const { copied, copy } = useCopyToClipboard()

function selectAll(e: Event) {
  (e.target as HTMLInputElement).select()
}

// Phones and tablets: offer the system share sheet (send the link straight to
// a chat) next to Copy.
const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  && !!window.matchMedia?.('(pointer: coarse)').matches

async function share() {
  try {
    await navigator.share({ title: 'Chakes', text: 'Join my game of Chakes', url: props.url })
  } catch {
    // Cancelled or refused: nothing to do.
  }
}
</script>

<template>
  <div class="share-link">
    <div class="field">
      <svg
        class="link-icon"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" />
        <path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />
      </svg>
      <input
        class="share-url"
        type="text"
        readonly
        :value="url"
        aria-label="Lobby link"
        @focus="selectAll"
      >
      <button
        type="button"
        class="copy"
        :class="{ copied }"
        @click="copy(props.url)"
      >
        <svg
          class="btn-icon"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path
            v-if="copied"
            d="M5 12.5l4.5 4.5L19 7.5"
          />
          <template v-else>
            <rect
              x="8.5"
              y="8.5"
              width="11"
              height="11"
              rx="2"
            />
            <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
          </template>
        </svg>
        {{ copied ? 'Copied' : 'Copy link' }}
      </button>
    </div>
    <button
      v-if="canShare"
      type="button"
      class="share"
      @click="share"
    >
      Share…
    </button>
    <span
      class="visually-hidden"
      aria-live="polite"
    >{{ copied ? 'Lobby link copied' : '' }}</span>
  </div>
</template>

<style scoped>
.share-link {
  display: flex;
  gap: 6px;
  width: 100%;
}
/* The link and its Copy button as one control. */
.field {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--bg);
  overflow: hidden;
}
.field:focus-within {
  border-color: var(--accent);
}
.link-icon,
.btn-icon {
  flex: none;
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.link-icon {
  margin-left: 10px;
  color: var(--text);
}
.share-url {
  flex: 1;
  min-width: 0;
  border: none;
  background: none;
  font-family: var(--mono);
  font-size: 13px;
  color: var(--text-h);
  text-overflow: ellipsis;
}
.share-url:focus {
  outline: none;
}
.copy {
  flex: none;
  align-self: stretch;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 7.5em;
  border: none;
  border-left: 1px solid var(--border-strong);
  border-radius: 0;
}
.copy.copied {
  color: var(--accent);
}
/* The field clips outside outlines; draw the focus ring inside the button. */
.copy:focus-visible {
  outline-offset: -3px;
}
.share {
  flex: none;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
