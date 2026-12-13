import { defineStore } from 'pinia'
import { ref } from 'vue'
import { describeError } from '@/services/api'
import * as catalogApi from '@/services/catalogApi'
import type { PieceDef } from '@/services/types'
import type { GameTypeInfo, OptionDescriptions, PieceGuide } from '@/services/catalogTypes'

export const useCatalogStore = defineStore('catalog', () => {
  /** Orthodox pieces with their default cooldowns (used by the variant editor's palette). */
  const pieceDefs = ref<PieceDef[]>([])
  const gameTypes = ref<GameTypeInfo[]>([])
  const optionDescriptions = ref<OptionDescriptions>({})
  /** Movement guides per game type, fetched on demand and kept for the session. */
  const pieceGuides = ref<Record<string, PieceGuide[]>>({})
  const loaded = ref(false)
  const loading = ref(false)
  /** Why the last load() failed; null when it succeeded or has not run yet. */
  const error = ref<string | null>(null)

  let inflight: Promise<void> | null = null

  /**
   * Fetch the game types, option descriptions and orthodox piece definitions. Never rejects: a failure is
   * reported through `error`, and calling load() again retries. Concurrent
   * calls share one request; once loaded it is a no-op.
   */
  function load(): Promise<void> {
    if (loaded.value) return Promise.resolve()
    if (inflight) return inflight
    loading.value = true
    error.value = null
    inflight = (async () => {
      try {
        const [types, defs] = await Promise.all([
          catalogApi.getGameTypesInfo(),
          catalogApi.getPieceDefs('orthodox'),
        ])
        pieceDefs.value = defs
        gameTypes.value = types.game_types
        optionDescriptions.value = types.options ?? {}
        loaded.value = true
      } catch (err) {
        error.value = describeError(err)
      } finally {
        loading.value = false
        inflight = null
      }
    })()
    return inflight
  }

  /** Movement guides of a game type (cached). Rejects if the request fails. */
  async function loadPieceGuide(gameType: string): Promise<PieceGuide[]> {
    const cached = pieceGuides.value[gameType]
    if (cached) return cached
    const guide = await catalogApi.getPieceGuide(gameType)
    pieceGuides.value[gameType] = guide
    return guide
  }

  return { pieceDefs, gameTypes, optionDescriptions, pieceGuides, loaded, loading, error, load, loadPieceGuide }
})
