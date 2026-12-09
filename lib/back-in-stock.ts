import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { subscribeBackInStock } from '@/modules/shop/lib/db/back-in-stock'
import { getProductById } from '@/modules/shop/lib/db/products'
import { getProductStorefrontReachability } from '@/modules/shop/lib/product-page-gate'
import { resolveProductStorefrontLinks } from '@/modules/shop/lib/product-storefront-link'
import type { ShpProduct } from '@/modules/shop/lib/types'
import { canBuy } from './search-variations'
import { restockDue, refreshRestockClock } from './restock'

// ---------------------------------------------------------------------------
// Signing somebody up for the shop's own back-in-stock email: the same alert
// the "Notify me" box on a sold-out product page takes, written through shop's
// own subscribe function, so the email that goes out when it is back, its
// wording and its unsubscribe link are all shop's.
//
// The same checks as the page's form (modules/shop/app/api/public/back-in-stock):
// the listing has to be one a shopper could open, and a variation has to be a
// live child of that listing, found through the shop.product-storefront-link
// seam rather than by reading the variations module's tables. Two more, for an
// assistant that can be wrong about a product: an alert is only taken for
// something that is really out of stock, and a listing sold in variations needs
// the variation, because the listing's own stock never comes back.
//
// Copied from the chat assistant (modules/ai-agent-for-live-chat/lib/shop/back-in-stock.ts)
// and kept in step by hand: the two modules never import each other.
// ---------------------------------------------------------------------------

export type RestockSignup =
  | { ok: true; product: string; dueBack: string | null }
  | { ok: false; reason: 'not_found' | 'needs_variation' | 'in_stock'; product?: string }

function soldOut(product: ShpProduct): boolean {
  return !canBuy({
    trackInventory: product.trackInventory,
    stockCount: product.stockCount,
    lowStockThreshold: product.lowStockThreshold,
    outOfStockBehaviour: product.outOfStockBehaviour,
    isPreOrder: product.isPreOrder,
  })
}

async function variationsTableExists(): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>(Prisma.sql`SELECT to_regclass('public.svr_variants') IS NOT NULL AS "exists"`)
  return rows[0]?.exists === true
}

/** The listing a variation child belongs to, or null when it is not one. */
async function parentListingId(childId: string): Promise<string | null> {
  if (!(await variationsTableExists())) return null
  const rows = await prisma.$queryRaw<Array<{ product_id: string }>>(Prisma.sql`
    SELECT sv."product_id" FROM "svr_variants" sv
    WHERE sv."child_product_id" = ${childId} AND sv."enabled" = true
    LIMIT 1
  `)
  return rows[0]?.product_id ?? null
}

async function hasVariations(listingId: string): Promise<boolean> {
  if (!(await variationsTableExists())) return false
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT sv."id" FROM "svr_variants" sv JOIN "shp_products" child ON child."id" = sv."child_product_id"
    WHERE sv."product_id" = ${listingId} AND sv."enabled" = true AND child."status" = 'ACTIVE'
    LIMIT 1
  `)
  return rows.length > 0
}

/**
 * Take an alert for `productId` (a product with no options, or the exact
 * variation) to `email`. The caller has already checked the address is one the
 * person really gave. Repeating it for the same person and product is harmless.
 */
export async function signUpForRestock(productId: string, email: string, memberId: string | null): Promise<RestockSignup> {
  const target = await getProductById(productId)
  if (!target || target.status !== 'ACTIVE') return { ok: false, reason: 'not_found' }

  let listing: ShpProduct = target
  let variantId: string | null = null
  const parentId = await parentListingId(target.id)
  if (parentId) {
    const parent = await getProductById(parentId)
    const link = parent ? (await resolveProductStorefrontLinks([target.id])).get(target.id) : undefined
    if (!parent || !link || link.slug !== parent.slug || !link.query) return { ok: false, reason: 'not_found' }
    listing = parent
    variantId = target.id
  }
  if (!(await getProductStorefrontReachability(listing)).reachable) return { ok: false, reason: 'not_found' }
  if (!variantId && (await hasVariations(listing.id))) return { ok: false, reason: 'needs_variation', product: listing.name }
  if (!soldOut(target)) return { ok: false, reason: 'in_stock', product: target.name }

  await subscribeBackInStock(listing.id, variantId, email, memberId)
  await refreshRestockClock()
  return { ok: true, product: target.name, dueBack: restockDue(target.restockExpectedDate) }
}
