import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import LobbyView from './LobbyView.vue'
import { MockWebSocket } from '@/services/__tests__/mockWebSocket'
import { router } from '@/router'
import type { GameSettings } from '@/chakes/types'

const SETTINGS: GameSettings = { gameType: 'orthodox', cooldowns: { King: 3 }, upsideDown: false }

const GameSetupStub = defineComponent({
  name: 'GameSetup',
  props: { initialSettings: { type: Object, default: undefined } },
  emits: ['start'],
  setup: () => () => h('div', { class: 'game-setup-stub' }),
})

function state(gameId: string, extra: Record<string, unknown> = {}) {
  return {
    board: [[{ name: 'King', owner: 'white' }, null], [null, { name: 'King', owner: 'black' }]],
    cooldowns: [[0, 0], [0, 0]],
    game_id: gameId,
    version: 1,
    promotion_pieces: ['Queen'],
    ...extra,
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('LobbyView starting games', () => {
  let wrapper: VueWrapper
  let ws: MockWebSocket
  let gamePost: { resolve: (r: Response) => void; reject: (e: unknown) => void } | null
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(async () => {
    vi.stubGlobal('WebSocket', MockWebSocket)
    MockWebSocket.reset()
    gamePost = null
    fetchMock.mockReset()
    fetchMock.mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/game?')) {
        return new Promise((resolve, reject) => { gamePost = { resolve, reject } })
      }
      if (url.startsWith('/api/piece-defs')) return Promise.resolve(json(200, { pieces: [] }))
      if (url.startsWith('/api/lobby')) return Promise.resolve(json(200, { server_name: 's', lobbies: [] }))
      return Promise.resolve(json(200, { game_types: [] }))
    })
    vi.stubGlobal('fetch', fetchMock)
    setActivePinia(createPinia())
    await router.push({ name: 'lobby', params: { name: 'my lobby' } })
    wrapper = mount(LobbyView, {
      props: { name: 'my lobby' },
      global: {
        plugins: [router],
        stubs: {
          GameSetup: GameSetupStub,
          ChakesBoard: true,
          RouterLink: true,
          OpponentStatus: true,
          LatencyToggle: true,
        },
      },
    })
    ws = MockWebSocket.last
    ws.serverOpen()
    ws.serverSend({ color: 'white' })
    await flushPromises()
  })

  afterEach(() => {
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  const gamePosts = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/game?'))

  it('ignores repeat starts while one is in flight and shows errors', async () => {
    const setup = wrapper.findComponent(GameSetupStub)
    setup.vm.$emit('start', SETTINGS)
    setup.vm.$emit('start', SETTINGS)
    await flushPromises()
    expect(gamePosts()).toHaveLength(1)
    expect(String(gamePosts()[0][0])).toMatch(/^\/api\/lobby\/my%20lobby\/game\?token=/)

    gamePost!.resolve(json(403, { detail: 'Only seated players can start a game.' }))
    await flushPromises()
    expect(wrapper.get('.host-error').text()).toBe("Couldn't start the game: Only seated players can start a game.")

    // A later attempt is allowed again; network errors are described too.
    setup.vm.$emit('start', SETTINGS)
    await flushPromises()
    expect(gamePosts()).toHaveLength(2)
    expect(wrapper.find('.host-error').exists()).toBe(false)
    gamePost!.reject(new TypeError('Failed to fetch'))
    await flushPromises()
    expect(wrapper.get('.host-error').text()).toMatch(/reach the server/)
  })

  it('keeps the finished game on screen during a rematch, and on failure', async () => {
    ws.serverSend(state('g1', { winner: 'white' }))
    await flushPromises()
    expect(wrapper.find('.game-result').exists()).toBe(true)

    // Joined a finished game: no local settings, and the lobby list has none
    // either, so rematch falls back to the setup screen.
    await wrapper.get('.game-result button.primary').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(GameSetupStub).exists()).toBe(true)
    expect(wrapper.get('.host-error').text()).toMatch(/choose them again/)

    // Start from setup; the server's new game arrives, then ends.
    wrapper.findComponent(GameSetupStub).vm.$emit('start', SETTINGS)
    await flushPromises()
    gamePost!.resolve(json(200, { game_id: 'g2' }))
    ws.serverSend(state('g2', { winner: 'black' }))
    await flushPromises()
    expect(wrapper.find('.game-result').exists()).toBe(true)

    // Rematch: while the request is pending nothing flips to the setup screen.
    await wrapper.get('.game-result button.primary').trigger('click')
    await flushPromises()
    expect(gamePosts()).toHaveLength(2)
    expect(wrapper.findComponent(GameSetupStub).exists()).toBe(false)
    expect(wrapper.get('.game-result button.primary').attributes('disabled')).toBeDefined()

    gamePost!.resolve(json(422, { detail: [{ loc: ['body', 'cooldowns'], msg: 'bad value' }] }))
    await flushPromises()
    // Failure: the old game is still shown, with the error.
    expect(wrapper.find('.game-result').exists()).toBe(true)
    expect(wrapper.get('.game-result .error').text()).toBe("Couldn't start the game: cooldowns: bad value")

    // Success: the new game's state message switches over.
    await wrapper.get('.game-result button.primary').trigger('click')
    await flushPromises()
    gamePost!.resolve(json(200, { game_id: 'g3' }))
    ws.serverSend(state('g3'))
    await flushPromises()
    expect(wrapper.find('.game-result').exists()).toBe(false)
  })

  it('treats a 409 as the opponent having started the next game first', async () => {
    // Rematch needs settings: play one game started from setup first.
    wrapper.findComponent(GameSetupStub).vm.$emit('start', SETTINGS)
    await flushPromises()
    gamePost!.resolve(json(200, { game_id: 'g2' }))
    ws.serverSend(state('g2', { winner: 'black' }))
    await flushPromises()

    // Both players press Rematch; the opponent's request wins.
    await wrapper.get('.game-result button.primary').trigger('click')
    await flushPromises()
    gamePost!.resolve(json(409, { detail: 'A game is in progress. A new one can start once it has ended.' }))
    await flushPromises()
    expect(wrapper.find('.game-result .error').exists()).toBe(false)
    ws.serverSend(state('g3'))
    await flushPromises()
    expect(wrapper.find('.game-result').exists()).toBe(false)
    expect(wrapper.find('.host-error').exists()).toBe(false)
  })

  it('clears a start error once a new game arrives', async () => {
    wrapper.findComponent(GameSetupStub).vm.$emit('start', SETTINGS)
    await flushPromises()
    gamePost!.reject(new TypeError('Failed to fetch'))
    await flushPromises()
    expect(wrapper.find('.host-error').exists()).toBe(true)
    ws.serverSend(state('g1', { winner: 'white' }))
    await flushPromises()
    expect(wrapper.find('.game-result .error').exists()).toBe(false)
  })

  it('shows connection problems', async () => {
    ws.serverClose(1006)
    await flushPromises()
    expect(wrapper.get('.conn-notice').text()).toContain('Reconnecting… (Connection lost.)')
  })

  it('shows terminal disconnects', async () => {
    ws.serverClose(4400, 'Invalid lobby name.')
    await flushPromises()
    expect(wrapper.get('.conn-notice').text()).toContain('Disconnected: Invalid lobby name.')
  })

  it('switches lobbies when the route param changes', async () => {
    await wrapper.setProps({ name: 'other.lobby' })
    expect(MockWebSocket.last).not.toBe(ws)
    expect(MockWebSocket.last.url).toMatch(/\/api\/lobby\/other\.lobby\/ws\?/)
    expect(ws.closedByClient).not.toBeNull()
  })
})

describe('lobby links', () => {
  it('round-trip names through the router', async () => {
    for (const name of ['my lobby', 'v1.2', 'x-y_z.', '...', 'Ünï cødé']) {
      const href = router.resolve({ name: 'lobby', params: { name } }).href
      expect(href.startsWith('/lobby/')).toBe(true)
      const url = new URL(href, 'https://chakes.example')
      // What the browser would load from a shared link:
      const back = router.resolve(url.pathname)
      expect(back.name).toBe('lobby')
      expect(back.params.name).toBe(name)
    }
  })
})
