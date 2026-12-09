// Turning shop rows into short facts a voice assistant can state. Pure, so the
// wording of "in stock" and "excluding VAT" is pinned by tests rather than
// scattered through queries.

export type StockFacts = {
  trackInventory: boolean
  stockCount: number | null
  lowStockThreshold: number | null
  outOfStockBehaviour: string | null
  isPreOrder: boolean
  /** The day it is due back, already written out ("Tuesday the 15th of
   *  December"), where the shop has one still ahead (lib/restock.ts). Only said
   *  while it is out of stock. */
  restockDue?: string | null
}

function dueBack(facts: StockFacts): string {
  return facts.restockDue ? `; due back in stock on ${facts.restockDue}` : ''
}

/** One honest sentence about whether it can be bought now. */
export function stockSummary(facts: StockFacts): string {
  if (facts.isPreOrder) return 'available to pre-order'
  if (!facts.trackInventory) return 'available'
  const count = facts.stockCount ?? 0
  if (count <= 0) {
    return facts.outOfStockBehaviour && facts.outOfStockBehaviour !== 'BLOCK'
      ? `out of stock right now but can still be ordered${dueBack(facts)}`
      : `out of stock right now${dueBack(facts)}`
  }
  if (facts.lowStockThreshold !== null && count <= facts.lowStockThreshold) return 'in stock, but only a few left'
  return 'in stock'
}

export function formatPrice(amount: number, symbol: string): string {
  const fixed = Number.isInteger(amount) ? amount.toFixed(0) : amount.toFixed(2)
  return `${symbol}${fixed}`
}

/** What the listed price means, so the assistant never says "including VAT" of
 *  a shop that keeps its prices net. */
export function priceBasis(taxMode: string): string {
  return taxMode === 'EXCLUSIVE' ? 'excluding VAT' : 'including VAT'
}

/** The price to quote: the sale price when there is a real one below the full price. */
export function effectivePrice(price: number, salePrice: number | null): { now: number; was: number | null } {
  if (salePrice !== null && salePrice > 0 && salePrice < price) return { now: salePrice, was: price }
  return { now: price, was: null }
}

export type PriceRange = { low: number; high: number }

export function describePriceRange(range: PriceRange, symbol: string): string {
  return range.low === range.high
    ? formatPrice(range.low, symbol)
    : `from ${formatPrice(range.low, symbol)} to ${formatPrice(range.high, symbol)}`
}

export type QuantityQuote = {
  quantity: number
  unitPrice: string
  /** Worked out here, to the penny, so the assistant never does the sum. */
  total: string
  stock: string
}

/** What `quantity` of one item costs and whether the shop has that many. */
export function quoteQuantity(quantity: number, unit: number, symbol: string, facts: StockFacts): QuantityQuote {
  const total = Math.round(unit * quantity * 100) / 100
  let stock: string
  if (facts.isPreOrder || !facts.trackInventory) {
    stock = stockSummary(facts)
  } else {
    const count = facts.stockCount ?? 0
    if (count >= quantity) stock = `enough in stock for ${quantity}`
    else if (count > 0) stock = `only ${count} in stock, fewer than the ${quantity} asked for`
    else stock = stockSummary(facts)
  }
  return { quantity, unitPrice: formatPrice(unit, symbol), total: formatPrice(total, symbol), stock }
}
