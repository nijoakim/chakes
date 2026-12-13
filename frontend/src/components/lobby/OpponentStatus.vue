<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { listLobbies } from '@/services/api'
import type { LobbySummary } from '@/services/types'
import { useVisibilityPolling } from '@/composables/useVisibilityPolling'
import PieceSprite from '@/components/chakes/PieceSprite.vue'
import ShareLink from './ShareLink.vue'

// The lobby socket does not announce joins, so the host's setup screen polls
// the REST lobby list (lightly, only while this component is mounted).
// The share link stays after the opponent joins (for inviting spectators), so
// the section keeps its height and the setup below it does not jump.
// The host always plays White.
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
  <section
    class="opponent-status"
    :class="{ joined: opponentJoined }"
    aria-label="Players"
  >
    <ul class="seats">
      <li class="seat">
        <span class="avatar">
          <PieceSprite
            name="King"
            color="white"
            decorative
          />
        </span>
        <span class="seat-text">
          <strong>You</strong>{{ ' ' }}<span class="seat-sub">White &middot; host</span>
        </span>
      </li>
      <li
        class="vs"
        aria-hidden="true"
      >
        vs
      </li>
      <li
        class="seat opponent"
        :class="{ empty: !opponentJoined }"
      >
        <span class="avatar">
          <PieceSprite
            v-if="opponentJoined"
            name="King"
            color="black"
            decorative
          />
          <span
            v-else
            class="dot"
            aria-hidden="true"
          />
        </span>
        <span
          class="seat-text"
          role="status"
        >
          <strong>
            <template v-if="opponentJoined">Opponent is here</template>
            <template v-else-if="loaded">Waiting for an opponent&hellip;</template>
            <template v-else>Checking who is here&hellip;</template>
          </strong>{{ ' ' }}<span class="seat-sub">Black</span>
        </span>
      </li>
      <li
        v-if="spectators > 0"
        class="spectators"
        aria-hidden="true"
      >
        {{ spectators }} watching
      </li>
    </ul>
    <!-- Always present, so screen readers announce the first spectator too. -->
    <span
      class="visually-hidden"
      role="status"
    >{{ spectators > 0 ? `${spectators} watching` : '' }}</span>
    <div class="invite">
      <span class="invite-label">
        {{ opponentJoined ? 'Invite spectators with this link' : 'Send your opponent this link' }}
      </span>
      <ShareLink :url="url" />
    </div>
  </section>
</template>

<style scoped>
/* A band as wide as the setup below it, in the setup cards' style. */
.opponent-status {
  width: min(1140px, 100%);
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 12px 32px;
  padding: 14px 20px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 4px);
  background: var(--surface);
  text-align: left;
}

/* ---- Seats ------------------------------------------------------------- */
.seats {
  flex: 1;
  min-width: 0;
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}
.seat {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.avatar {
  flex: none;
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border-radius: 50%;
  /* A board square's colour keeps either side's piece legible in both themes. */
  background: var(--board-light);
  border: 2px solid var(--accent);
}
.avatar :deep(.piece-img) {
  width: 30px;
  height: 30px;
}
.opponent.empty .avatar {
  background: none;
  border: 2px dashed var(--border-strong);
}
.seat-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.25;
}
.seat-text strong {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-h);
}
.opponent.empty .seat-text strong {
  font-weight: 500;
  color: var(--text);
}
.seat-sub {
  font-size: 13px;
  color: var(--text);
}
.vs {
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text);
  opacity: 0.7;
}
.spectators {
  white-space: nowrap;
  padding: 2px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  font-size: 13px;
  color: var(--text);
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--border-strong);
  animation: pulse 1.4s ease-in-out infinite alternate;
}
@keyframes pulse {
  from { opacity: 0.35; }
  to   { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .dot { animation: none; }
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* ---- Invite link ------------------------------------------------------- */
.invite {
  flex: 0 1 460px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.invite-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-h);
}
.joined .invite-label {
  font-weight: 400;
  color: var(--text);
}

/* Phones: the seats, then the buttons; the URL itself would be cut off at
   this width, so it is left out. */
@media (max-width: 860px) {
  .opponent-status {
    flex-direction: column;
    align-items: stretch;
    padding: 12px;
  }
  /* Both seats side by side, the spectators under them. */
  .seats {
    display: grid;
    grid-template-columns: 1fr 1fr;
    align-items: start;
  }
  .vs {
    display: none;
  }
  .spectators {
    justify-self: start;
  }
  .invite {
    flex: none;
  }
  .opponent-status :deep(.share-url),
  .opponent-status :deep(.link-icon) {
    display: none;
  }
  .opponent-status :deep(.share-link .field) {
    flex: 1;
  }
  .opponent-status :deep(.share-link .copy) {
    flex: 1;
    border-left: none;
    padding-block: 10px;
  }
}
</style>
