import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { COPIED_FEEDBACK_MS, useCopyToClipboard } from './useCopyToClipboard'

describe('useCopyToClipboard', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>()

  beforeEach(() => {
    vi.useFakeTimers()
    writeText.mockReset()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('copies and shows feedback briefly', async () => {
    writeText.mockResolvedValue()
    const scope = effectScope()
    const { copied, copy } = scope.run(() => useCopyToClipboard())!
    expect(await copy('https://x/lobby/a%20b')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('https://x/lobby/a%20b')
    expect(copied.value).toBe(true)
    vi.advanceTimersByTime(COPIED_FEEDBACK_MS)
    expect(copied.value).toBe(false)
    scope.stop()
  })

  it('stays quiet when the clipboard is unavailable', async () => {
    writeText.mockRejectedValue(new Error('denied'))
    const scope = effectScope()
    const { copied, copy } = scope.run(() => useCopyToClipboard())!
    expect(await copy('x')).toBe(false)
    expect(copied.value).toBe(false)
    scope.stop()
  })

  it('clears its timer with the scope', async () => {
    writeText.mockResolvedValue()
    const scope = effectScope()
    const { copy } = scope.run(() => useCopyToClipboard())!
    await copy('x')
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})
