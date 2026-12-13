<script setup lang="ts">
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'

const props = defineProps<{ url: string }>()

const { copied, copy } = useCopyToClipboard()

function selectAll(e: Event) {
  (e.target as HTMLInputElement).select()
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
      :class="{ copied }"
      @click="copy(props.url)"
    >
      {{ copied ? 'Copied' : 'Copy' }}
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
  min-width: 5.5em;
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
