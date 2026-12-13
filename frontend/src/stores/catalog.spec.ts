import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ApiError } from '@/services/api'
import * as catalogApi from '@/services/catalogApi'
import { useCatalogStore } from './catalog'

vi.mock('@/services/catalogApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/catalogApi')>()
  return { ...actual, getGameTypesInfo: vi.fn(), getPieceGuide: vi.fn(), getPieceDefs: vi.fn() }
})

const getGameTypesInfo = vi.mocked(catalogApi.getGameTypesInfo)
const getPieceDefs = vi.mocked(catalogApi.getPieceDefs)

const DEFS = [{ name: 'Queen', default_cooldown: 9 }]

const TYPES = {
  game_types: [{ id: 'orthodox', name: 'Orthodox', description: 'Classic chess' }],
  options: { cooldown: 'Each piece rests after moving.' },
}

describe('catalog store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
    getPieceDefs.mockResolvedValue(DEFS)
  })

  it('loads game types, option descriptions and the orthodox piece definitions', async () => {
    getGameTypesInfo.mockResolvedValue(TYPES)
    const catalog = useCatalogStore()
    const p = catalog.load()
    expect(catalog.loading).toBe(true)
    await p
    expect(catalog.loading).toBe(false)
    expect(catalog.loaded).toBe(true)
    expect(catalog.error).toBeNull()
    expect(catalog.gameTypes).toEqual(TYPES.game_types)
    expect(catalog.optionDescriptions).toEqual(TYPES.options)
    expect(catalog.pieceDefs).toEqual(DEFS)
    expect(getPieceDefs).toHaveBeenCalledWith('orthodox')

    await catalog.load()
    expect(getGameTypesInfo).toHaveBeenCalledTimes(1)
    expect(getPieceDefs).toHaveBeenCalledTimes(1)
  })

  it('shares one request between concurrent loads', async () => {
    getGameTypesInfo.mockResolvedValue(TYPES)
    const catalog = useCatalogStore()
    await Promise.all([catalog.load(), catalog.load()])
    expect(getGameTypesInfo).toHaveBeenCalledTimes(1)
  })

  it('does not throw on failure, exposes the error and retries on the next load', async () => {
    getGameTypesInfo.mockRejectedValueOnce(new ApiError('GET failed', 503, 'Service unavailable'))
    const catalog = useCatalogStore()
    await expect(catalog.load()).resolves.toBeUndefined()
    expect(catalog.error).toBe('Service unavailable')
    expect(catalog.loaded).toBe(false)
    expect(catalog.loading).toBe(false)
    expect(catalog.gameTypes).toEqual([])

    getGameTypesInfo.mockResolvedValueOnce(TYPES)
    const retry = catalog.load()
    expect(catalog.error).toBeNull()
    await retry
    expect(catalog.loaded).toBe(true)
    expect(catalog.gameTypes).toEqual(TYPES.game_types)
  })
})
