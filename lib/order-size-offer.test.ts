import { describe, expect, it } from 'vitest'
import { listingOrderSizeOffer, orderSizeOffer, type OrderSizeRules } from './order-size-offer'

const rules: OrderSizeRules = new Map([['dynamic office solutions', { supplier: 'Dynamic Office Solutions', threshold: 389 }]])

describe('orderSizeOffer', () => {
  it('gives the published bulk price and says a big enough quantity gets it', () => {
    // The live chat that prompted this: 18 chairs at £83, £4 inside the price.
    const offer = orderSizeOffer({ now: 83, supplier: 'Dynamic Office Solutions', deduction: 4, rules, quantity: 18, symbol: '£' })
    expect(offer).toEqual({
      appliesTo: 'this item',
      price: '£79',
      insteadOf: '£83',
      whenSpending: '£389 or more on Dynamic Office Solutions offer prices',
      forQuantity: { quantity: 18, total: '£1422', reachesIt: true, shortBy: null },
    })
  })

  it('counts the threshold on the reduced price, as the checkout does', () => {
    // 5 x £79 = £395 reaches £389; 4 x £79 = £316 falls £73 short, though 4 x £83 would not either.
    expect(orderSizeOffer({ now: 83, supplier: 'Dynamic Office Solutions', deduction: 4, rules, quantity: 5, symbol: '£' })?.forQuantity?.reachesIt).toBe(true)
    expect(orderSizeOffer({ now: 83, supplier: 'Dynamic Office Solutions', deduction: 4, rules, quantity: 4, symbol: '£' })?.forQuantity).toEqual({
      quantity: 4, total: '£316', reachesIt: false, shortBy: '£73',
    })
  })

  it('matches the supplier whatever its case', () => {
    expect(orderSizeOffer({ now: 83, supplier: ' dynamic OFFICE solutions ', deduction: 4, rules, quantity: null, symbol: '£' })?.price).toBe('£79')
  })

  it('says nothing without both a rule and an amount', () => {
    expect(orderSizeOffer({ now: 83, supplier: 'Someone Else', deduction: 4, rules, quantity: 18, symbol: '£' })).toBeNull()
    expect(orderSizeOffer({ now: 83, supplier: null, deduction: 4, rules, quantity: 18, symbol: '£' })).toBeNull()
    expect(orderSizeOffer({ now: 83, supplier: 'Dynamic Office Solutions', deduction: null, rules, quantity: 18, symbol: '£' })).toBeNull()
    expect(orderSizeOffer({ now: 83, supplier: 'Dynamic Office Solutions', deduction: 0, rules, quantity: 18, symbol: '£' })).toBeNull()
    expect(orderSizeOffer({ now: 83, supplier: 'Dynamic Office Solutions', deduction: 4, rules: new Map(), quantity: 18, symbol: '£' })).toBeNull()
  })

  it('never takes a price below nothing', () => {
    expect(orderSizeOffer({ now: 3, supplier: 'Dynamic Office Solutions', deduction: 4, rules, quantity: null, symbol: '£' })?.price).toBe('£0')
  })
})

describe('listingOrderSizeOffer', () => {
  it('gives one figure when every option shares it', () => {
    const offer = listingOrderSizeOffer(
      [
        { now: 83, supplier: 'Dynamic Office Solutions', deduction: 4 },
        { now: 83, supplier: 'Dynamic Office Solutions', deduction: 4 },
      ],
      rules,
      '£',
    )
    expect(offer).toMatchObject({ appliesTo: 'every option', price: '£79', insteadOf: '£83', forQuantity: null })
  })

  it('gives the lowest as "from" and says only some options carry it', () => {
    const offer = listingOrderSizeOffer(
      [
        { now: 83, supplier: 'Dynamic Office Solutions', deduction: 4 },
        { now: 99, supplier: 'Dynamic Office Solutions', deduction: 6 },
        { now: 120, supplier: 'Dynamic Office Solutions', deduction: null },
      ],
      rules,
      '£',
    )
    expect(offer).toMatchObject({ appliesTo: 'some options', price: 'from £79', insteadOf: 'from £83' })
  })

  it('is null when no option carries one', () => {
    expect(listingOrderSizeOffer([{ now: 83, supplier: 'Dynamic Office Solutions', deduction: null }], rules, '£')).toBeNull()
  })
})
