import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db/prisma', () => ({ prisma: {} }))

import { describeColour, parseHex } from './swatch-colours'

// Average colours read from real fabric swatches (centre of the picture).
const looks = (r: number, g: number, b: number) => describeColour(r, g, b)

describe('describeColour', () => {
  it('calls a salmon shade pink as well as orange', () => {
    // A salmon fabric the shop filed under Orange; customers call it pink.
    const salmon = looks(195, 136, 110)
    expect(salmon.looks).toBe('salmon pink')
    expect(salmon.families).toEqual(expect.arrayContaining(['pink', 'orange']))
  })

  it('calls a lavender grey both grey and purple', () => {
    // A lavender grey filed under Grey; the customer saw "the lighter purple".
    const lavender = looks(118, 117, 138)
    expect(lavender.families).toEqual(expect.arrayContaining(['grey', 'purple']))
    expect(lavender.looks).toMatch(/^greyish /)
  })

  it('keeps strong colours to their own family', () => {
    expect(looks(244, 67, 43).families).toEqual(expect.arrayContaining(['orange', 'red']))
    expect(looks(244, 67, 43).families).not.toContain('pink')
    expect(looks(22, 58, 117).families).toEqual(['blue'])
    expect(looks(44, 33, 53)).toEqual({ looks: 'dark purple', families: ['purple'] })
    expect(looks(174, 222, 86).families).toContain('green')
  })

  it('names neutrals before hues', () => {
    expect(looks(21, 17, 18).looks).toBe('black')
    expect(looks(240, 240, 242).looks).toBe('white')
    expect(looks(111, 122, 126).families).toEqual(['grey'])
    expect(looks(217, 215, 189).looks).toBe('cream')
    expect(looks(100, 65, 40).families).toEqual(['brown'])
  })

  it('does not call a dark teal black', () => {
    const teal = looks(3, 50, 52)
    expect(teal.families).toContain('teal')
    expect(teal.families).not.toContain('black')
  })
})

describe('parseHex', () => {
  it('reads long and short hex, with or without the hash', () => {
    expect(parseHex('#C3886E')).toEqual([195, 136, 110])
    expect(parseHex('ccc')).toEqual([204, 204, 204])
    expect(parseHex('https://example.com/a.webp')).toBeNull()
  })
})
