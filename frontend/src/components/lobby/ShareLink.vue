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
      {{ copied ? 'Copied' : 'Copy link' }}
    </button>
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
.share-url {
  flex: 1;
  min-width: 0;
  font-family: var(--mono);
  font-size: 13px;
  color: var(--text);
}
.share-link button {
  flex: none;
  min-width: 6.5em;
}
.share-link button.copied {
  border-color: var(--accent);
  color: var(--accent);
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
