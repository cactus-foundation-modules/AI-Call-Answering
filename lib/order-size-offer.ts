// The shop's own published bulk price, in words the assistant can state.
//
// Shop's order-size deduction (modules/shop/lib/order-size-deduction.ts): a
// product may carry a per-item amount inside its price that comes off once the
// order holds enough of that supplier's offer items. The product page already
// says so ("Get it for just £79 when you spend £389 or more on ... offer
// prices"). Learned on a live chat: a visitor asked for a bulk discount on 18
// chairs worth well over the threshold, and the assistant - which had never been
// told the figure existed - quoted the full price and passed it to the team.
// This file is how the assistant learns the figure the page already promises.
//
// Copied into the chat assistant (modules/ai-agent-for-live-chat/lib/shop/
// order-size-offer.ts) and kept in step by hand: the two modules never import
// each other. Pure, so the arithmetic is pinned by tests: the rule's own pieces
// come from shop, and the sums here follow its checkout exactly (per item, never
// below nothing, the threshold counted on the reduced price of offer items only).

import { deductionAmount } from '@/modules/shop/lib/order-size-deduction'
import { formatPrice } from './product-format'

/** A supplier's threshold, keyed by lower-cased supplier name. */
export type OrderSizeRules = ReadonlyMap<string, { supplier: string; threshold: number }>

export type OrderSizeOffer = {
  /** Which items it covers: "this item", "every option" or "some options". */
  appliesTo: string
  /** The price per item once the order is big enough ("from £79" on a listing
   *  whose options differ). */
  price: string
  /** What one costs today, below the threshold. */
  insteadOf: string
  /** The spend that unlocks it, as the product page words it. */
  whenSpending: string
  /** For the quantity asked about: the total at the reduced price, and whether
   *  that quantity alone reaches the threshold. Null when no quantity was given. */
  forQuantity: {
    quantity: number
    total: string
    reachesIt: boolean
    /** How much more of the same supplier's offer items is needed. Null once
     *  reached. */
    shortBy: string | null
  } | null
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/** What comes off one item, capped so a price never goes below nothing - the
 *  same cap the checkout applies. Null when nothing would come off. */
function perItem(now: number, stored: number | null): number | null {
  const amount = deductionAmount(stored)
  if (amount == null) return null
  const capped = Math.min(amount, Math.max(0, now))
  return capped > 0 ? round2(capped) : null
}

function spendWords(threshold: number, supplier: string, symbol: string): string {
  return `${formatPrice(threshold, symbol)} or more on ${supplier} offer prices`
}

/** The offer on one settled item (a product with no variations, or one exact
 *  variation), or null when it has none. `now` is the price charged today. */
export function orderSizeOffer(params: {
  now: number
  supplier: string | null
  /** The stored per-item amount, as a number (numberOrNull). */
  deduction: number | null
  rules: OrderSizeRules
  quantity: number | null
  symbol: string
}): OrderSizeOffer | null {
  const { now, supplier, deduction, rules, quantity, symbol } = params
  const rule = supplier ? rules.get(supplier.trim().toLowerCase()) : undefined
  if (!rule) return null
  const off = perItem(now, deduction)
  if (off == null) return null
  const reduced = round2(now - off)
  let forQuantity: OrderSizeOffer['forQuantity'] = null
  if (quantity !== null && quantity > 0) {
    const total = round2(reduced * quantity)
    const reachesIt = total >= rule.threshold
    forQuantity = {
      quantity,
      total: formatPrice(total, symbol),
      reachesIt,
      shortBy: reachesIt ? null : formatPrice(round2(rule.threshold - total), symbol),
    }
  }
  return {
    appliesTo: 'this item',
    price: formatPrice(reduced, symbol),
    insteadOf: formatPrice(now, symbol),
    whenSpending: spendWords(rule.threshold, rule.supplier, symbol),
    forQuantity,
  }
}

/** One variation of a listing, as listingOrderSizeOffer needs it. */
export type OfferVariation = { now: number; supplier: string | null; deduction: number | null }

/**
 * The offer across a listing's variations, before the customer has chosen one:
 * the lowest reduced price among those that carry it, and whether every option
 * does. Null when none does. The exact figure is one get_product call away once
 * they choose, so nothing here is per quantity.
 */
export function listingOrderSizeOffer(variations: readonly OfferVariation[], rules: OrderSizeRules, symbol: string): OrderSizeOffer | null {
  const offers = variations.flatMap((v) => {
    const rule = v.supplier ? rules.get(v.supplier.trim().toLowerCase()) : undefined
    const off = rule ? perItem(v.now, v.deduction) : null
    return rule && off != null ? [{ rule, reduced: round2(v.now - off), now: v.now }] : []
  })
  if (offers.length === 0) return null
  const cheapest = offers.reduce((a, b) => (b.reduced < a.reduced ? b : a))
  const sameEverywhere = offers.every((o) => o.reduced === cheapest.reduced && o.now === cheapest.now)
  const thresholds = new Set(offers.map((o) => `${o.rule.supplier}|${o.rule.threshold}`))
  return {
    appliesTo: offers.length === variations.length ? 'every option' : 'some options',
    price: sameEverywhere ? formatPrice(cheapest.reduced, symbol) : `from ${formatPrice(cheapest.reduced, symbol)}`,
    insteadOf: sameEverywhere ? formatPrice(cheapest.now, symbol) : `from ${formatPrice(cheapest.now, symbol)}`,
    whenSpending: thresholds.size === 1
      ? spendWords(cheapest.rule.threshold, cheapest.rule.supplier, symbol)
      : 'a set amount on that supplier\'s offer prices, which differs by option: call get_product with their options for the figure',
    forQuantity: null,
  }
}

/** What the model must do with an offer. Appended to priceNote only when there
 *  is one, so a shop that does not run the feature never reads a word of it. */
export const ORDER_SIZE_OFFER_NOTE =
  'orderSizeOffer is the shop\'s own published bulk price, the one its product page shows: once the order holds whenSpending, each item costs orderSizeOffer.price instead of insteadOf, and the basket takes it off by itself with no code needed. Whenever they ask about a discount, a bulk or trade price, or want a large quantity, tell them this first, with the figures, and say from forQuantity whether their quantity already gets it (or how much more of that supplier\'s offer items would). Only if they then want more off than that, say the team can look at it and offer a callback. Never say a discount might be possible without first giving this one.'
