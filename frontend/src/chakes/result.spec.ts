import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { describeResult, winReason } from './result'
import GameResult from '@/components/chakes/GameResult.vue'

const none = { white: false, black: false }
const blackChecked = { white: false, black: true }

describe('describeResult', () => {
  it('reports a draw to everyone', () => {
    for (const viewer of ['white', 'black', null] as const) {
      expect(describeResult('draw', viewer, none, none)).toEqual({
        outcome: 'draw', headline: 'Draw', summary: 'Neither side wins.',
      })
    }
    expect(winReason('draw', blackChecked, none)).toBe('')
  })

  it('reports wins and losses to players', () => {
    expect(describeResult('white', 'white', blackChecked, none)).toEqual({
      outcome: 'won', headline: 'You won!', summary: 'White wins by checkmate',
    })
    expect(describeResult('white', 'black', none, none)).toEqual({
      outcome: 'lost', headline: 'You lost', summary: 'White wins',
    })
  })

  it('names the winner for spectators', () => {
    expect(describeResult('white', null, blackChecked, none)).toEqual({
      outcome: 'neutral', headline: 'White wins', summary: 'By checkmate',
    })
    expect(describeResult('black', null, none, none).summary).toBe('Game over')
  })
})

describe('GameResult', () => {
  it('renders a draw', () => {
    const w = mount(GameResult, {
      props: { winner: 'draw', playerColor: 'black', isHost: false, inCheck: none, inAntiCheck: none },
    })
    expect(w.get('h2').text()).toBe('Draw')
    expect(w.classes()).toContain('draw')
    expect(w.findAll('.winner-piece .piece-img')).toHaveLength(2)
  })
})
