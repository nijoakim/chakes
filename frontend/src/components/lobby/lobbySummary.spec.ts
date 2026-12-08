import { describe, expect, it } from 'vitest'
import { MAX_LOBBY_NAME_LENGTH, validateLobbyName } from './lobbySummary'

describe('validateLobbyName', () => {
  it('accepts what the backend accepts', () => {
    for (const name of ['', 'a', 'my lobby', 'v1.2_final-ish', 'Ünïcødé 名前', '...', 'x'.repeat(MAX_LOBBY_NAME_LENGTH)]) {
      expect(validateLobbyName(name), name).toBeNull()
    }
  })

  it('counts characters, not UTF-16 units', () => {
    // 40 letters outside the BMP: 80 UTF-16 units, 40 code points.
    expect(validateLobbyName('𝒜'.repeat(MAX_LOBBY_NAME_LENGTH))).toBeNull()
    expect(validateLobbyName('𝒜'.repeat(MAX_LOBBY_NAME_LENGTH + 1))).toMatch(/40 characters/)
  })

  it('rejects what the backend rejects', () => {
    expect(validateLobbyName('x'.repeat(MAX_LOBBY_NAME_LENGTH + 1))).toMatch(/40 characters/)
    expect(validateLobbyName(' lead')).toMatch(/start or end with a space/)
    expect(validateLobbyName('trail ')).toMatch(/start or end with a space/)
    for (const bad of ['a/b', 'a?b', 'a#b', '100%', 'tab\there', 'emoji 🙂']) {
      expect(validateLobbyName(bad), bad).toMatch(/Use only/)
    }
  })

  it('rejects names that are URL dot segments', () => {
    expect(validateLobbyName('.')).toMatch(/more than dots/)
    expect(validateLobbyName('..')).toMatch(/more than dots/)
  })
})
