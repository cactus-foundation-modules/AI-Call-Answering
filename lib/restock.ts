import { calendarDateIn } from '@/lib/config/timezone'
import { getSiteTimezone } from '@/lib/config/timezone.server'
import { getShopConfigCached } from '@/modules/shop/lib/config'
import { formatRestockDay, upcomingRestockDate } from '@/modules/shop/lib/sold-out'

// ---------------------------------------------------------------------------
// When a sold-out product is due back, in the words the shop's own product page
// uses ("Tuesday the 15th of December"). Shop owns the rule (lib/sold-out.ts):
// only a day that is still ahead is worth saying, and only while the owner has
// "show the expected date" switched on, so the assistant never tells a caller
// something the page itself would not.
//
// Copied from the chat assistant (modules/ai-agent-for-live-chat/lib/shop/restock.ts)
// and kept in step by hand: the two modules never import each other.
//
// The site's calendar day and the setting are the same for every call on the
// site, so they are read once a minute and shared, which keeps the per-row
// formatting synchronous inside the queries that build stock facts. Each
// product query refreshes the clock before it maps its rows.
// ---------------------------------------------------------------------------

type Clock = { today: string; show: boolean; readAt: number }

const CLOCK_TTL_MS = 60_000

let clock: Clock | null = null

/** Read the site's calendar day and the shop's setting, at most once a minute. */
export async function refreshRestockClock(): Promise<void> {
  if (clock && Date.now() - clock.readAt < CLOCK_TTL_MS) return
  try {
    const [timezone, config] = await Promise.all([getSiteTimezone(), getShopConfigCached()])
    clock = { today: calendarDateIn(new Date(), timezone), show: config.soldOutShowRestockDate, readAt: Date.now() }
  } catch {
    // Without the day nothing is said about a restock date, which is the safe
    // way to be wrong: the stock line still says it is out of stock.
    clock = null
  }
}

/**
 * The day a sold-out row is due back, written out, or null: no date, a date
 * already gone, the owner hiding dates, or the clock not read yet. `raw` is the
 * row's restock_expected_date as 'YYYY-MM-DD'.
 */
export function restockDue(raw: string | null | undefined): string | null {
  if (!clock || !clock.show) return null
  const day = upcomingRestockDate(raw, clock.today)
  if (!day) return null
  return formatRestockDay(day, clock.today) || null
}
