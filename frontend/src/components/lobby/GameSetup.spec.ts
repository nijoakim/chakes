import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ApiError } from '@/services/api'
import * as catalogApi from '@/services/catalogApi'
import type { InitialBoardResponse, PieceDef } from '@/services/types'
import type { GameTypesResponse, PieceGuide } from '@/services/catalogTypes'
import type { GameSettings } from '@/chakes/types'
import GameSetup from './GameSetup.vue'

vi.mock('@/services/catalogApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/catalogApi')>()
  return {
    ...actual,
    getGameTypesInfo: vi.fn(),
    getPieceDefs: vi.fn(),
    getPieceGuide: vi.fn(),
    getSetupPreview: vi.fn(),
  }
})

const api = vi.mocked(catalogApi)

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const TYPES: GameTypesResponse = {
  game_types: [
    { id: 'orthodox', name: 'Orthodox' },
    { id: 'capablanca', name: 'Capablanca' },
  ],
  options: { cooldown: 'Pieces rest after moving.' },
}

const PIECES: Record<string, PieceDef[]> = {
  orthodox: [
    { name: 'Rook', default_cooldown: 3 },
    { name: 'Knight', default_cooldown: 3 },
  ],
  capablanca: [
    { name: 'Rook', default_cooldown: 3 },
    { name: 'Archbishop', default_cooldown: 3 },
  ],
}

const BOARD: InitialBoardResponse = {
  board: [[{ name: 'Rook', owner: 'white' } as never, null], [null, null]],
  size_x: 2,
  size_y: 2,
}

function guideFor(name: string): PieceGuide {
  return { name, default_cooldown: 3, notes: '', movement: { size: 5, origin: { x: 2, y: 2 }, squares: [], hurdles: [] } }
}

let wrapper: VueWrapper | null = null

function mountSetup(props: { initialSettings?: GameSettings; busy?: boolean; opponentJoined?: boolean | null } = {}) {
  wrapper = mount(GameSetup, { props, attachTo: document.body })
  return wrapper
}

const startButton = (w: VueWrapper) => w.get('button.start-btn')
const startEvents = (w: VueWrapper) => (w.emitted('start') ?? []) as [GameSettings][]
const pieceNames = (w: VueWrapper) => w.findAll('.dials .piece-name').map((n) => n.text())
const offsetInput = (w: VueWrapper, name: string) => w.get(`input[aria-label="${name} offset from the base cooldown, in seconds"]`)
/** The headline cooldown of a piece's dial, e.g. "6s". */
const shownCooldown = (w: VueWrapper, name: string) =>
  w.findAll('.dial').find((d) => d.find('.piece-name').exists() && d.get('.piece-name').text() === name)!
    .get('.effective').text().match(/^\d+s/)?.[0]

beforeEach(() => {
  setActivePinia(createPinia())
  vi.resetAllMocks()
  api.getGameTypesInfo.mockResolvedValue(TYPES)
  api.getPieceDefs.mockImplementation(async (gt) => PIECES[gt] ?? [])
  api.getSetupPreview.mockResolvedValue(BOARD)
  api.getPieceGuide.mockImplementation(async (gt) => (PIECES[gt] ?? []).map((p) => guideFor(p.name)))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('GameSetup', () => {
  it('lists the variant pieces and starts with their cooldowns', async () => {
    const w = mountSetup()
    await flushPromises()
    expect(w.findAll('[role="radiogroup"] input[type="radio"]')).toHaveLength(2)
    expect(pieceNames(w)).toEqual(['Knight', 'Rook'])
    expect(startButton(w).attributes('disabled')).toBeUndefined()

    await startButton(w).trigger('click')
    expect(startEvents(w)).toEqual([[{ gameType: 'orthodox', cooldowns: { Knight: 3, Rook: 3 }, upsideDown: false }]])
  })

  it('restores the initial settings', async () => {
    const w = mountSetup({ initialSettings: { gameType: 'orthodox', cooldowns: { Knight: 2, Rook: 6 }, upsideDown: true } })
    await flushPromises()
    await startButton(w).trigger('click')
    expect(startEvents(w)[0]![0]).toEqual({ gameType: 'orthodox', cooldowns: { Knight: 2, Rook: 6 }, upsideDown: true })
    expect(api.getSetupPreview).toHaveBeenCalledWith('orthodox', true)
  })

  it('shows loading and keeps Start disabled until the pieces arrive', async () => {
    const pending = deferred<PieceDef[]>()
    api.getPieceDefs.mockReturnValueOnce(pending.promise)
    const w = mountSetup()
    await flushPromises()
    expect(w.text()).toContain('Loading pieces…')
    expect(startButton(w).attributes('disabled')).toBeDefined()
    await startButton(w).trigger('click')
    expect(startEvents(w)).toHaveLength(0)

    pending.resolve(PIECES.orthodox!)
    await flushPromises()
    expect(pieceNames(w)).toEqual(['Knight', 'Rook'])
    expect(startButton(w).attributes('disabled')).toBeUndefined()
  })

  it('shows an error with a retry when the pieces fail to load', async () => {
    api.getPieceDefs.mockRejectedValueOnce(new ApiError('GET failed', 422, 'Unknown game type: orthodox'))
    const w = mountSetup()
    await flushPromises()
    const alert = w.get('.cooldown-card [role="alert"]')
    expect(alert.text()).toContain('Unknown game type: orthodox')
    expect(startButton(w).attributes('disabled')).toBeDefined()

    await alert.get('button').trigger('click')
    await flushPromises()
    expect(w.find('.cooldown-card [role="alert"]').exists()).toBe(false)
    expect(pieceNames(w)).toEqual(['Knight', 'Rook'])
    expect(startButton(w).attributes('disabled')).toBeUndefined()
  })

  it('only sends cooldowns of the selected variant after a quick switch (stale defs bug)', async () => {
    const w = mountSetup()
    await flushPromises()

    const slow = deferred<PieceDef[]>()
    api.getPieceDefs.mockReturnValueOnce(slow.promise)
    await w.get('input[value="capablanca"]').setValue(true)
    // The previous variant's pieces are still listed, but Start must not use them.
    expect(startButton(w).attributes('disabled')).toBeDefined()
    await startButton(w).trigger('click')
    expect(startEvents(w)).toHaveLength(0)

    slow.resolve(PIECES.capablanca!)
    await flushPromises()
    await startButton(w).trigger('click')
    expect(startEvents(w)).toEqual([[{ gameType: 'capablanca', cooldowns: { Archbishop: 3, Rook: 3 }, upsideDown: false }]])
  })

  it('ignores out-of-order responses when the variant changes quickly', async () => {
    const w = mountSetup()
    await flushPromises()

    const capa = deferred<PieceDef[]>()
    const ortho = deferred<PieceDef[]>()
    api.getPieceDefs.mockReturnValueOnce(capa.promise).mockReturnValueOnce(ortho.promise)
    await w.get('input[value="capablanca"]').setValue(true)
    await w.get('input[value="orthodox"]').setValue(true)

    ortho.resolve(PIECES.orthodox!)
    await flushPromises()
    capa.resolve(PIECES.capablanca!) // late answer for a variant no longer selected
    await flushPromises()

    expect(pieceNames(w)).toEqual(['Knight', 'Rook'])
    await startButton(w).trigger('click')
    expect(startEvents(w)[0]![0]).toMatchObject({ gameType: 'orthodox', cooldowns: { Knight: 3, Rook: 3 } })
  })

  it('shows an error with a retry for the preview', async () => {
    api.getSetupPreview.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const w = mountSetup()
    await flushPromises()
    const alert = w.get('.preview-card [role="alert"]')
    expect(alert.text()).toMatch(/could not be loaded/)
    // The preview is informational: Start still works.
    expect(startButton(w).attributes('disabled')).toBeUndefined()

    await alert.get('button').trigger('click')
    await flushPromises()
    expect(w.find('.preview-card [role="alert"]').exists()).toBe(false)
    expect(w.find('.preview-card .board-preview').exists()).toBe(true)
  })

  it('shows an error with a retry when the variants fail to load', async () => {
    api.getGameTypesInfo.mockRejectedValueOnce(new ApiError('GET failed', 500, 'Internal error'))
    const w = mountSetup()
    await flushPromises()
    const alert = w.get('.variant-card [role="alert"]')
    expect(alert.text()).toContain('Internal error')
    expect(w.find('[role="radiogroup"]').exists()).toBe(false)

    await alert.get('button').trigger('click')
    await flushPromises()
    expect(w.find('.variant-card [role="alert"]').exists()).toBe(false)
    expect(w.findAll('[role="radiogroup"] input')).toHaveLength(2)
  })

  it('disables Start and shows progress while busy', async () => {
    const w = mountSetup({ busy: true })
    await flushPromises()
    expect(startButton(w).attributes('disabled')).toBeDefined()
    expect(startButton(w).attributes('aria-busy')).toBe('true')
    expect(startButton(w).text()).toBe('Starting…')
    await startButton(w).trigger('click')
    expect(startEvents(w)).toHaveLength(0)

    await w.setProps({ busy: false })
    expect(startButton(w).attributes('disabled')).toBeUndefined()
    expect(startButton(w).text()).toBe('Start game')
  })

  it('validates offset inputs inline and blocks Start until fixed', async () => {
    const w = mountSetup()
    await flushPromises()
    const rook = offsetInput(w, 'Rook')

    for (const bad of ['abc', '-4', '3598', '']) { // base is 3: -4 goes below 0, +3598 above 3600
      await rook.setValue(bad)
      expect(rook.attributes('aria-invalid'), bad).toBe('true')
      expect(w.get('.cooldown-card .field-error[role="alert"]').text()).not.toBe('')
      expect(startButton(w).attributes('disabled')).toBeDefined()
    }
    await rook.trigger('change')
    expect((rook.element as HTMLInputElement).value).toBe('') // invalid text is kept

    await rook.setValue('4')
    await rook.trigger('change')
    expect(rook.attributes('aria-invalid')).toBe('false')
    expect(w.find('.field-error').exists()).toBe(false)
    expect(startButton(w).attributes('disabled')).toBeUndefined()
    expect((rook.element as HTMLInputElement).value).toBe('+4s') // normalised
    expect(shownCooldown(w, 'Rook')).toBe('7s')

    await startButton(w).trigger('click')
    expect(startEvents(w)[0]![0].cooldowns).toEqual({ Knight: 3, Rook: 7 })
  })

  it('validates the typed base cooldown', async () => {
    const w = mountSetup()
    await flushPromises()
    const baseInput = w.get('input[aria-label="Base cooldown in seconds"]')
    await baseInput.setValue('-2')
    expect(baseInput.attributes('aria-invalid')).toBe('true')
    expect(startButton(w).attributes('disabled')).toBeDefined()

    await baseInput.setValue('5s')
    await baseInput.trigger('change')
    expect(baseInput.attributes('aria-invalid')).toBe('false')
    await startButton(w).trigger('click')
    expect(startEvents(w)[0]![0].cooldowns).toEqual({ Knight: 5, Rook: 5 })
  })

  it('moves every piece with the base, keeping overrides as offsets', async () => {
    const w = mountSetup()
    await flushPromises()
    await offsetInput(w, 'Rook').setValue('+2')
    await offsetInput(w, 'Knight').setValue('−1')
    await w.get('button[aria-label="Increase base cooldown"]').trigger('click')
    expect(offsetInput(w, 'Rook').element).toHaveProperty('value', '+2s')
    expect(offsetInput(w, 'Knight').element).toHaveProperty('value', '−1s')
    expect(shownCooldown(w, 'Rook')).toBe('6s')
    expect(shownCooldown(w, 'Knight')).toBe('3s')
    await startButton(w).trigger('click')
    expect(startEvents(w)[0]![0].cooldowns).toEqual({ Knight: 3, Rook: 6 })
  })

  it('steps and resets a piece offset', async () => {
    const w = mountSetup()
    await flushPromises()
    await w.get('button[aria-label="Increase Rook offset"]').trigger('click')
    await w.get('button[aria-label="Increase Rook offset"]').trigger('click')
    expect(offsetInput(w, 'Rook').element).toHaveProperty('value', '+2s')
    expect(shownCooldown(w, 'Rook')).toBe('5s')
    await w.get('button[aria-label="Reset Rook to the base cooldown"]').trigger('click')
    expect(offsetInput(w, 'Rook').element).toHaveProperty('value', '±0s')
    expect(w.find('button[aria-label="Reset Rook to the base cooldown"]').exists()).toBe(false)
  })

  it('shows the guide of the selected piece', async () => {
    const w = mountSetup()
    await flushPromises()
    expect(w.get('#setup-guide-heading').text()).toBe('How the Knight moves')
    await w.findAll('.piece-btn')[1]!.trigger('click')
    expect(w.get('#setup-guide-heading').text()).toBe('How the Rook moves')
  })

  it('shows an error with a retry when the piece guide fails to load', async () => {
    api.getPieceGuide.mockRejectedValueOnce(new ApiError('GET failed', 503, 'Try again later'))
    const w = mountSetup()
    await flushPromises()
    const alert = w.get('.guide-card [role="alert"]')
    expect(alert.text()).toContain('Try again later')
    await alert.get('button').trigger('click')
    await flushPromises()
    expect(w.get('#setup-guide-heading').text()).toBe('How the Knight moves')
  })

  it('shows the guide piece with its cooldown as currently set', async () => {
    const w = mountSetup()
    await flushPromises()
    expect(w.get('.guide-card .cooldown').text()).toBe('3s cooldown')
    await w.get('button[aria-label="Increase Knight offset"]').trigger('click')
    expect(w.get('.guide-card .cooldown').text()).toBe('4s cooldown')
  })

  it('starts upside-down when the toggle in the variant card is pressed', async () => {
    const w = mountSetup()
    await flushPromises()
    const toggle = w.get('.variant-card button.flip-btn')
    expect(toggle.attributes('aria-pressed')).toBe('false')
    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.attributes('aria-pressed')).toBe('true')
    expect(w.get('.variant-card .picker').classes()).toContain('flipped')
    expect(api.getSetupPreview).toHaveBeenLastCalledWith('orthodox', true)
    expect(w.findAll('.summary .chip').map((c) => c.text())).toContain('Upside-down')
    await startButton(w).trigger('click')
    expect(startEvents(w)[0]![0].upsideDown).toBe(true)
  })

  it('sums up the settings as chips in the start bar', async () => {
    const w = mountSetup()
    await flushPromises()
    const chips = () => w.findAll('.summary .chip').map((c) => c.text())
    expect(chips()).toEqual(['Orthodox', '3s base cooldown'])
    await w.get('button[aria-label="Increase Rook offset"]').trigger('click')
    expect(chips()).toEqual(['Orthodox', '3s base cooldown', '1 custom'])
  })

  it("says in the start bar whether the opponent is here, unless Start is blocked", async () => {
    const w = mountSetup({ opponentJoined: null })
    await flushPromises()
    const status = () => w.get('.start-status').text()
    expect(status()).toBe('')
    await w.setProps({ opponentJoined: false })
    expect(status()).toBe('Waiting for an opponent')
    await w.setProps({ opponentJoined: true })
    expect(status()).toBe('Opponent is here')
    await offsetInput(w, 'Rook').setValue('abc')
    expect(status()).toBe('Fix the highlighted cooldowns to start.')
  })

  it('opens the variant editor from the variant card', async () => {
    const w = mountSetup()
    await flushPromises()
    await w.get('.variant-card .editor-btn').trigger('click')
    expect(w.emitted('open-editor')).toHaveLength(1)
  })

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(max-width: 860px)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }))
    })
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('shows the piece guide in a bottom sheet when a piece is tapped', async () => {
      const w = mountSetup()
      await flushPromises()
      const sheet = w.get('dialog.guide-sheet')
      expect((sheet.element as HTMLDialogElement).open).toBe(false)

      await w.findAll('.piece-btn')[1]!.trigger('click')
      expect((sheet.element as HTMLDialogElement).open).toBe(true)
      expect(sheet.get('#setup-guide-heading').text()).toBe('How the Rook moves')

      await sheet.get('.done-btn').trigger('click')
      expect((sheet.element as HTMLDialogElement).open).toBe(false)
    })
  })
})
