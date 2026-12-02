import { describe, expect, it, vi } from 'vitest'

vi.mock('@/modules/ai/lib/keys', () => ({ listAiKeys: vi.fn(), getAiKeyStatus: vi.fn() }))

import { splitElevenLabsKeys } from './ai-keys'

const entry = (id: string, apiKey: string | null, fromEnv = false) => ({ id, label: id, apiKey, fromEnv })

describe('splitElevenLabsKeys', () => {
  it('makes the first readable key the main one and the rest fallbacks, in order', () => {
    const out = splitElevenLabsKeys([entry('env', 'k-env', true), entry('a', 'k-a'), entry('b', 'k-b')])
    expect(out.main).toEqual({ apiKey: 'k-env', fromEnv: true })
    expect(out.fallbacks.map((f) => f.id)).toEqual(['a', 'b'])
  })

  it('skips an unreadable first key for the main one but keeps it listed', () => {
    const out = splitElevenLabsKeys([entry('a', null), entry('b', 'k-b'), entry('c', 'k-c')])
    expect(out.main).toEqual({ apiKey: 'k-b', fromEnv: false })
    expect(out.fallbacks.map((f) => f.id)).toEqual(['a', 'c'])
  })

  it('has no main key when nothing is readable', () => {
    expect(splitElevenLabsKeys([]).main).toBeNull()
    const out = splitElevenLabsKeys([entry('a', null)])
    expect(out.main).toBeNull()
    expect(out.fallbacks).toHaveLength(1)
  })
})
