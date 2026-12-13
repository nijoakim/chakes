<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { listLobbies } from '@/services/api'
import type { LobbySummary } from '@/services/types'
import { useVisibilityPolling } from '@/composables/useVisibilityPolling'
import ShareLink from './ShareLink.vue'

// The lobby socket does not announce joins, so the host's setup screen polls
// the REST lobby list (lightly, only while this component is mounted).
// The share link stays after the opponent joins (for inviting spectators), so
// the strip keeps its height and the setup below it does not jump.
const props = defineProps<{ lobbyName: string; url: string }>()

/** Whether the opponent has joined; null until the first poll answers. */
const joined = defineModel<boolean | null>('joined', { default: null })

const POLL_INTERVAL_MS = 3000
const REQUEST_TIMEOUT_MS = 5000

const summary = ref<LobbySummary | null>(null)
const loaded = ref(false)

useVisibilityPolling(async () => {
  try {
    const data = await listLobbies({ signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    summary.value = data.lobbies.find((l) => l.name === props.lobbyName) ?? null
  } catch {
    summary.value = null
  } finally {
    loaded.value = true
  }
}, POLL_INTERVAL_MS)

// `players` counts seats assigned (host included), not live connections.
const opponentJoined = computed(() => (summary.value?.players ?? 0) >= 2)
const spectators = computed(() => summary.value?.spectators ?? 0)

watch([opponentJoined, loaded], ([j, l]) => { joined.value = l ? j : null }, { immediate: true })
</script>

<template>
  <div
    class="opponent-status"
    :class="{ joined: opponentJoined }"
  >
    <p
      class="status-line"
      role="status"
    >
      <span
        class="dot"
        aria-hidden="true"
      />
      <span class="text">
        <template v-if="opponentJoined">
          Opponent is here &mdash; start when you're ready.
        </template>
        <template v-else-if="loaded">
          Waiting for an opponent &mdash; send them the link.
        </template>
        <template v-else>
          Checking who is here&hellip;
        </template>
      </span>
      <span
        v-if="spectators > 0"
        class="spectators"
      >{{ spectators }} watching</span>
    </p>
    <ShareLink :url="url" />
  </div>
</template>

<style scoped>
/* A strip as wide as the setup below it, in the setup cards' style. */
.opponent-status {
  width: min(1140px, 100%);
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px 16px;
  padding: 10px 16px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 4px);
  background: var(--surface);
  text-align: left;
}
.opponent-status.joined {
  border-color: var(--accent-border);
  background: var(--accent-bg);
}
.status-line {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-h);
}
.text {
  min-width: 0;
}
.opponent-status :deep(.share-link) {
  flex: 0 1 440px;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: var(--border-strong);
  animation: pulse 1.4s ease-in-out infinite alternate;
}
.joined .dot {
  background: var(--accent);
  animation: none;
}
.spectators {
  margin-left: auto;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 400;
  color: var(--text);
}
@keyframes pulse {
  from { opacity: 0.35; }
  to   { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .dot { animation: none; }
}

/* Phones: the status on its own line, then the buttons; the URL itself would
   be cut off at this width, so it is left out. */
@media (max-width: 860px) {
  .opponent-status {
    flex-direction: column;
    align-items: stretch;
    padding: 10px 12px;
  }
  .opponent-status :deep(.share-link) {
    flex: none;
  }
  .opponent-status :deep(.share-url) {
    display: none;
  }
  .opponent-status :deep(.share-link button) {
    flex: 1;
  }
}
</style>
