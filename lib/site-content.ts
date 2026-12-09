import { prisma } from '@/lib/db/prisma'
import { getSiteUrl } from '@/lib/config/env'
import { htmlLinks, markdownLinks, plainTextLinks, siteLink, type RawLink, type SiteLink } from './site-links'

// ---------------------------------------------------------------------------
// The shop's own words, searched live: its published pages (terms, delivery,
// returns, about) and, where the Gazette module is installed, its articles.
//
// The owner used to paste policy into the extra instructions, where it drifted
// from the real pages; one caller with a damaged desk could not be told where
// to upload the photos, though the returns page says exactly that. Now the
// assistant asks for the passages that match the question and quotes them.
//
// Pages are Puck trees with rich text nested inside blocks, so the text is
// walked out generically (no knowledge of any block palette), split into short
// passages under their nearest heading, and scored by how many of the
// question's words each contains. Cached for a few minutes: a page edit
// reaches the phone within that.
//
// Each passage also carries the links written into it (an article the page
// cites, a form it points to) and the page or article's own address, as ids the
// send tools can turn back into the shop's own web addresses. A caller who
// asks "can you text me that article?" gets it, and the model never types a
// web address of its own (site-links.ts).
// ---------------------------------------------------------------------------

export type Passage = {
  source: string
  heading: string
  text: string
  /** The page or article itself. Set once the document's address is known. */
  page?: SiteLink
  /** Links written into this passage, in reading order. Absent when none. */
  links?: SiteLink[]
  /** An article's byline, as the blog prints it. Absent for pages and for
   *  an article with no author. */
  author?: string
  /** The day an article was published, 'YYYY-MM-DD'. Lets the model tell
   *  this year's holiday dates from last year's. Absent for pages. */
  published?: string
}

const CACHE_MS = 5 * 60_000
const PASSAGE_CHARS = 700
const MAX_PASSAGES = 3
const MAX_LINKS_PER_PASSAGE = 5

// Keys whose strings are never copy: ids, colours, urls, styling.
const SKIP_KEY = /(^id$|Id$|url|href|src|color|colour|class|icon|slug|padding|margin|width|height|align|variant|mode|target|style|bg|pattern|image|menu|gap|size|sticky|type|meta|og)/i
const HEADING_TYPES = /^(heading|Heading|SectionHeading|Title)$/

function looksLikeCopy(value: string): boolean {
  const text = value.trim()
  if (text.length < 3) return false
  if (/^#[0-9a-f]{3,8}$/i.test(text) || /^var\(--/.test(text)) return false
  if (/^https?:\/\//i.test(text) || text.startsWith('/')) return false
  // Settings are single words ("false", "none", "normal", "lg"); copy has spaces.
  // A one-word heading still arrives as a rich-text run, which is read apart.
  if (!/\s/.test(text)) return false
  return true
}

function stripHtml(html: string): string {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/gi, ' ')
}

type Chunk = { heading: boolean; text: string; links?: RawLink[] }

function withLinks(chunk: Chunk, links: RawLink[]): Chunk {
  return links.length > 0 ? { ...chunk, links } : chunk
}

/** A rich-text run's link mark, if it has one: { type: 'link', attrs: { href } }. */
function markLink(marks: unknown, label: string): RawLink[] {
  if (!Array.isArray(marks)) return []
  for (const mark of marks) {
    if (!mark || typeof mark !== 'object') continue
    const { type, attrs } = mark as { type?: unknown; attrs?: unknown }
    const href = attrs && typeof attrs === 'object' ? (attrs as { href?: unknown }).href : undefined
    if (type === 'link' && typeof href === 'string') return [{ label, href }]
  }
  return []
}

const LINK_LABEL_KEYS = ['label', 'text', 'title'] as const

/** A block that is itself a link (a button, a card): a string href or url
 *  beside a string label. */
function blockLink(object: Record<string, unknown>): RawLink | null {
  const href = typeof object.href === 'string' ? object.href : typeof object.url === 'string' ? object.url : null
  if (!href) return null
  for (const key of LINK_LABEL_KEYS) {
    const label = object[key]
    if (typeof label === 'string' && label.trim()) return { label: stripHtml(label).replace(/\s+/g, ' ').trim(), href }
  }
  return null
}

/** Text out of any Puck tree, including rich-text documents nested in a
 *  block's props, in reading order, with headings marked. Pure. */
export function extractChunks(data: unknown): Chunk[] {
  const chunks: Chunk[] = []
  const visit = (node: unknown, key: string, inHeading: boolean): void => {
    if (typeof node === 'string') {
      if (!SKIP_KEY.test(key) && looksLikeCopy(node)) {
        const text = stripHtml(node).replace(/\s+/g, ' ').trim()
        if (text) chunks.push(withLinks({ heading: inHeading || /^(title|heading)$/i.test(key), text }, htmlLinks(node)))
      }
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, key, inHeading)
      return
    }
    if (!node || typeof node !== 'object') return
    const object = node as Record<string, unknown>
    const isHeading = inHeading || (typeof object.type === 'string' && HEADING_TYPES.test(object.type))
    // A rich-text leaf: { type: 'text', text: '...' }.
    if (object.type === 'text' && typeof object.text === 'string') {
      const text = object.text.replace(/\s+/g, ' ').trim()
      if (text) chunks.push(withLinks({ heading: isHeading, text }, markLink(object.marks, text)))
      return
    }
    // A button or card: its label is read here, once, with the link it carries.
    const link = blockLink(object)
    if (link) chunks.push({ heading: false, text: link.label, links: [link] })
    for (const [childKey, value] of Object.entries(object)) {
      if (childKey === 'root') continue
      if (link && (LINK_LABEL_KEYS as readonly string[]).includes(childKey)) continue
      visit(value, childKey, isHeading)
    }
  }
  visit(data, '', false)
  // Rich text arrives one run at a time ("Report it ", "within five days"):
  // runs that are not headings and follow each other are one paragraph.
  return chunks
}

/** Passages of about PASSAGE_CHARS, each under the heading it sits beneath. */
/** Passages of about PASSAGE_CHARS, each under the heading it sits beneath,
 *  with the links its words carried. siteUrl resolves links written as a path
 *  ("/returns"). Pure. */
export function toPassages(source: string, chunks: Chunk[], siteUrl = ''): Passage[] {
  const passages: Passage[] = []
  let heading = ''
  let buffer = ''
  let links: SiteLink[] = []
  const flush = () => {
    if (buffer.trim()) passages.push({ source, heading, text: buffer.trim(), ...(links.length > 0 ? { links } : {}) })
    buffer = ''
    links = []
  }
  const addLinks = (raw: readonly RawLink[] | undefined) => {
    for (const entry of raw ?? []) {
      const link = siteLink(entry, siteUrl)
      if (link && !links.some((known) => known.id === link.id) && links.length < MAX_LINKS_PER_PASSAGE) links.push(link)
    }
  }
  for (const chunk of chunks) {
    if (chunk.heading) {
      flush()
      heading = chunk.text.slice(0, 120)
      continue
    }
    if (buffer.length + chunk.text.length > PASSAGE_CHARS) flush()
    buffer += `${buffer ? ' ' : ''}${chunk.text}`
    addLinks(chunk.links)
  }
  flush()
  return passages
}

const STOP = new Set(['the', 'and', 'for', 'you', 'your', 'can', 'what', 'how', 'does', 'with', 'are', 'have', 'from', 'that', 'this', 'about', 'there', 'will', 'when', 'which', 'any', 'get', 'its', 'our', 'is', 'do', 'to', 'of', 'a', 'an', 'in', 'on', 'it', 'my', 'me', 'i', 'be', 'or', 'if', 'at'])

export function queryTokens(query: string): string[] {
  return [...new Set(query.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((word) => word.length > 2 && !STOP.has(word)))]
}

/** A word matches its plural and simple endings ("photo" finds "photos"). */
function stem(word: string): string {
  return word.replace(/(ies|es|s|ing|ed)$/, '') || word
}

/** The best passages for a question. A word in the heading or page title
 *  counts double: "returns" belongs to the returns page first. Pure. */
export function rankPassages(passages: Passage[], query: string, limit: number = MAX_PASSAGES): Passage[] {
  const tokens = queryTokens(query).map(stem)
  if (tokens.length === 0) return []
  const scored = passages.map((passage) => {
    const body = passage.text.toLowerCase()
    const label = `${passage.source} ${passage.heading}`.toLowerCase()
    let score = 0
    for (const token of tokens) {
      if (body.includes(token)) score += 1
      if (label.includes(token)) score += 2
    }
    return { passage, score }
  })
  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.passage)
}

let pagesCache: { at: number; passages: Passage[]; titles: string[] } | null = null
let postsCache: { at: number; passages: Passage[] } | null = null

async function tableExists(table: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ present: boolean }>>`SELECT to_regclass(${`public.${table}`}) IS NOT NULL AS present`
  return rows[0]?.present === true
}

async function pagePassages(): Promise<{ passages: Passage[]; titles: string[] }> {
  if (pagesCache && Date.now() - pagesCache.at < CACHE_MS) return pagesCache
  const rows = await prisma.$queryRaw<Array<{ slug: string; title: string; publishedData: unknown; body: string | null }>>`
    SELECT "slug", "title", "publishedData", "body" FROM "InfoPage" WHERE "status"::text = 'published' ORDER BY "title"
  `
  const site = getSiteUrl()
  const passages: Passage[] = []
  for (const row of rows) {
    const body = row.body ?? ''
    const chunks: Chunk[] = row.publishedData
      ? extractChunks(row.publishedData)
      : [withLinks({ heading: false, text: stripHtml(body).replace(/\s+/g, ' ').trim() }, [...htmlLinks(body), ...markdownLinks(body)])]
    const page = siteLink({ label: row.title, href: `/${row.slug}` }, site)
    passages.push(...toPassages(row.title, chunks, site).map((passage) => (page ? { ...passage, page } : passage)))
  }
  pagesCache = { at: Date.now(), passages, titles: rows.map((row) => row.title) }
  return pagesCache
}

/** Whether the Gazette serves posts at the site root rather than under
 *  /gazette: its own setting, read the way site-content already reads its
 *  posts, so this module needs nothing of the Gazette's code. Read through
 *  to_jsonb so a Gazette older than the setting reads as the default. */
async function postsAtRoot(): Promise<boolean> {
  if (!(await tableExists('gz_settings'))) return false
  const rows = await prisma.$queryRaw<Array<{ style: string | null }>>`
    SELECT to_jsonb(s) ->> 'post_url_style' AS "style" FROM "gz_settings" s WHERE s."id" = 'singleton' LIMIT 1
  `
  return rows[0]?.style === 'ROOT'
}

async function postPassages(): Promise<Passage[]> {
  if (postsCache && Date.now() - postsCache.at < CACHE_MS) return postsCache.passages
  if (!(await tableExists('gz_posts'))) return []
  // The byline is the one the blog prints (gazette's post cards): the
  // author's display name, else their username, else the name an imported
  // post carried. Learned on a live chat: asked who wrote an article, the
  // assistant could not say.
  const rows = await prisma.$queryRaw<Array<{ slug: string; title: string; excerpt: string | null; builder_data: unknown; author: string | null; published: string | null }>>`
    SELECT p."slug", p."title", p."excerpt", p."builder_data",
           COALESCE(NULLIF(u."displayName", ''), u."username", NULLIF(p."imported_author_name", '')) AS author,
           to_char(p."published_at", 'YYYY-MM-DD') AS published
    FROM "gz_posts" p LEFT JOIN "User" u ON u."id" = p."author_id"
    WHERE p."status" = 'PUBLISHED' AND p."is_private" = false AND (p."published_at" IS NULL OR p."published_at" <= CURRENT_TIMESTAMP)
    ORDER BY p."published_at" DESC NULLS LAST LIMIT 500
  `
  const site = getSiteUrl()
  const rootUrls = await postsAtRoot()
  const passages: Passage[] = []
  for (const row of rows) {
    const chunks: Chunk[] = [
      ...(row.excerpt ? [{ heading: false, text: row.excerpt }] : []),
      ...extractChunks(row.builder_data),
    ]
    const page = siteLink({ label: row.title, href: rootUrls ? `/${row.slug}` : `/gazette/${row.slug}` }, site)
    const about = { ...(row.author ? { author: row.author } : {}), ...(row.published ? { published: row.published } : {}) }
    passages.push(...toPassages(row.title, chunks, site).map((passage) => ({ ...passage, ...about, ...(page ? { page } : {}) })))
  }
  postsCache = { at: Date.now(), passages }
  return passages
}

export async function searchPages(query: string): Promise<{ passages: Passage[]; pages: string[] }> {
  const { passages, titles } = await pagePassages()
  return { passages: rankPassages(passages, query), pages: titles }
}

export async function searchGuides(query: string): Promise<Passage[]> {
  return rankPassages(await postPassages(), query)
}

// -- social profiles -----------------------------------------------------------

export type SocialProfile = { platform: string; link: SiteLink }

const PLATFORM_NAMES: Record<string, string> = {
  'twitter-x': 'X (Twitter)',
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  github: 'GitHub',
  tiktok: 'TikTok',
}

/** Every link in every Social Links block in a page's or layout's builder
 *  data, in reading order. Pure. */
export function socialLinksIn(data: unknown): Array<{ platform: string; url: string }> {
  const out: Array<{ platform: string; url: string }> = []
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (!node || typeof node !== 'object') return
    const record = node as Record<string, unknown>
    if (record.type === 'SocialLinks' && record.props && typeof record.props === 'object') {
      const items = (record.props as Record<string, unknown>).items
      if (Array.isArray(items)) {
        for (const item of items) {
          if (!item || typeof item !== 'object') continue
          const { platform, url } = item as Record<string, unknown>
          if (typeof url === 'string' && url.trim()) out.push({ platform: typeof platform === 'string' ? platform : '', url: url.trim() })
        }
      }
    }
    for (const value of Object.values(record)) walk(value)
  }
  walk(data)
  return out
}

let socialCache: { at: number; profiles: SocialProfile[] } | null = null

/**
 * The shop's own social media pages, as its site links to them: every Social
 * Links block in a published layout (the footer, usually) or page. Learned on
 * a live chat: asked for the shop's LinkedIn, the assistant searched the pages,
 * found nothing (the links sit in the footer, which is not a page) and said it
 * could not see one.
 */
export async function socialProfiles(): Promise<SocialProfile[]> {
  if (socialCache && Date.now() - socialCache.at < CACHE_MS) return socialCache.profiles
  const rows = await prisma.$queryRaw<Array<{ data: unknown }>>`
    SELECT "publishedData" AS data FROM "Layout" WHERE "status"::text = 'published' AND "publishedData"::text LIKE '%"SocialLinks"%'
    UNION ALL
    SELECT "publishedData" AS data FROM "InfoPage" WHERE "status"::text = 'published' AND "publishedData"::text LIKE '%"SocialLinks"%'
  `
  const profiles: SocialProfile[] = []
  for (const row of rows) {
    for (const item of socialLinksIn(row.data)) {
      const name = PLATFORM_NAMES[item.platform] ?? ''
      const link = siteLink({ label: name, href: item.url }, '')
      if (link && !profiles.some((known) => known.link.id === link.id)) profiles.push({ platform: name || new URL(link.url).hostname.replace(/^www\./, ''), link })
    }
  }
  socialCache = { at: Date.now(), profiles }
  return profiles
}

/** Every page and article the shop publishes, every link written into them,
 *  and every address written out in the owner's instructions, by id: the only
 *  web addresses the send tools will put in a text or an email. */
export async function sendableLinks(instructions: string): Promise<Map<string, SiteLink>> {
  const [{ passages }, posts, social] = await Promise.all([pagePassages(), postPassages(), socialProfiles().catch(() => [] as SocialProfile[])])
  const index = new Map<string, SiteLink>()
  for (const passage of [...passages, ...posts]) {
    for (const link of [...(passage.page ? [passage.page] : []), ...(passage.links ?? [])]) {
      if (!index.has(link.id)) index.set(link.id, link)
    }
  }
  for (const profile of social) {
    if (!index.has(profile.link.id)) index.set(profile.link.id, profile.link)
  }
  for (const link of plainTextLinks(instructions)) {
    if (!index.has(link.id)) index.set(link.id, link)
  }
  return index
}

// -- reviews ------------------------------------------------------------------

export type ReviewDigest = {
  count: number
  averageRating: number | null
  /** Short quotes, best match for the question first, newest otherwise. */
  quotes: Array<{ rating: number; title: string; text: string; verifiedPurchase: boolean }>
}

/** Published reviews for a product and, for a listing with variations, every
 *  variation of it (shoppers review the colour they bought). */
export async function productReviews(productId: string, query: string | null): Promise<ReviewDigest | null> {
  if (!(await tableExists('rvw_reviews'))) return null
  const variations = await tableExists('svr_variants')
  const rows = await prisma.$queryRaw<Array<{ rating: number; title: string | null; body: string | null; verified_purchase: boolean }>>`
    SELECT r."rating", r."title", r."body", r."verified_purchase" FROM "rvw_reviews" r
    WHERE r."status" = 'PUBLISHED'
      AND (r."product_id" = ${productId}
        OR (${variations} AND r."product_id" IN (
          SELECT "child_product_id" FROM "svr_variants" WHERE "product_id" = ${productId}
          UNION SELECT "product_id" FROM "svr_variants" WHERE "child_product_id" = ${productId})))
    ORDER BY COALESCE(r."published_at", r."created_at") DESC LIMIT 200
  `
  if (rows.length === 0) return { count: 0, averageRating: null, quotes: [] }
  const average = rows.reduce((sum, row) => sum + row.rating, 0) / rows.length
  const tokens = query ? queryTokens(query).map(stem) : []
  const ranked = rows
    .map((row, index) => {
      const text = `${row.title ?? ''} ${row.body ?? ''}`.toLowerCase()
      return { row, score: tokens.filter((token) => text.includes(token)).length * 100 - index }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
  return {
    count: rows.length,
    averageRating: Math.round(average * 10) / 10,
    quotes: ranked.map(({ row }) => ({
      rating: row.rating,
      title: (row.title ?? '').slice(0, 120),
      text: (row.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
      verifiedPurchase: row.verified_purchase,
    })),
  }
}

/** What the shop's customers say about the shop as a whole: its Google rating
 *  (the Google Reviews module's, where installed) and every published product
 *  review taken together (the Reviews module's, where installed), each with a
 *  few short quotes. Null when the site has neither. */
export type ShopReviewDigest = {
  google: { rating: number | null; count: number | null; placeName: string | null; mapsUrl: string | null; quotes: Array<{ rating: number; text: string }> } | null
  products: { count: number; averageRating: number | null; quotes: Array<{ rating: number; title: string; text: string }> } | null
}

/**
 * Learned on a live chat: asked "does Deskwell have good reviews?", the
 * assistant could only look up one product's reviews and said it could not
 * see the shop's. Only reviews the shop itself shows are read: a Google review
 * the owner hid, or one below the module's own minimum rating, never appears.
 */
export async function shopReviews(): Promise<ShopReviewDigest | null> {
  const [googleTables, productTable] = await Promise.all([
    Promise.all([tableExists('grv_settings'), tableExists('grv_reviews')]).then(([a, b]) => a && b),
    tableExists('rvw_reviews'),
  ])
  if (!googleTables && !productTable) return null

  let google: ShopReviewDigest['google'] = null
  if (googleTables) {
    const settings = await prisma.$queryRaw<Array<{ place_rating: unknown; place_rating_count: unknown; place_name: string | null; place_maps_url: string | null; min_rating: unknown }>>`
      SELECT "place_rating", "place_rating_count", "place_name", "place_maps_url", "min_rating" FROM "grv_settings" LIMIT 1
    `
    const row = settings[0]
    const minRating = Number(row?.min_rating ?? 0) || 0
    const quotes = await prisma.$queryRaw<Array<{ rating: number; text: string | null }>>`
      SELECT "rating", "text" FROM "grv_reviews"
      WHERE "hidden" = false AND "rating" >= ${minRating} AND COALESCE(trim("text"), '') <> ''
      ORDER BY "published_at" DESC NULLS LAST LIMIT 3
    `
    const rating = row?.place_rating === null || row?.place_rating === undefined ? null : Number(row.place_rating)
    const count = row?.place_rating_count === null || row?.place_rating_count === undefined ? null : Number(row.place_rating_count)
    if (row && (rating !== null || quotes.length > 0)) {
      google = {
        rating: Number.isFinite(rating) ? rating : null,
        count: Number.isFinite(count) ? count : null,
        placeName: row.place_name?.trim() || null,
        mapsUrl: row.place_maps_url?.trim() || null,
        quotes: quotes.map((quote) => ({ rating: quote.rating, text: (quote.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) })),
      }
    }
  }

  let products: ShopReviewDigest['products'] = null
  if (productTable) {
    const totals = await prisma.$queryRaw<Array<{ count: number; average: unknown }>>`
      SELECT COUNT(*)::int AS count, AVG("rating") AS average FROM "rvw_reviews" WHERE "status" = 'PUBLISHED'
    `
    const count = totals[0]?.count ?? 0
    if (count > 0) {
      const quotes = await prisma.$queryRaw<Array<{ rating: number; title: string | null; body: string | null }>>`
        SELECT "rating", "title", "body" FROM "rvw_reviews"
        WHERE "status" = 'PUBLISHED' AND COALESCE(trim("body"), '') <> ''
        ORDER BY "rating" DESC, COALESCE("published_at", "created_at") DESC LIMIT 3
      `
      products = {
        count,
        averageRating: Math.round(Number(totals[0]?.average ?? 0) * 10) / 10,
        quotes: quotes.map((quote) => ({ rating: quote.rating, title: (quote.title ?? '').slice(0, 120), text: (quote.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) })),
      }
    }
  }
  return { google, products }
}
