import { Prisma } from '@prisma/client'
import sharp from 'sharp'
import { prisma } from '@/lib/db/prisma'

// ---------------------------------------------------------------------------
// What colour each shade actually is, read from the shop's own swatches.
//
// Shade names are often trade names that say nothing about the colour:
// "Bisque", "Harbour", "Ember". The shop's colour filter files each under a
// family, but by hand and not always the way a customer sees it (a salmon
// pink fabric was filed under Orange only). So the swatch itself is read: a
// hex for a SWATCH option, the picture for an IMAGE one, its centre averaged
// and put into everyday colour words. A shade between two colours belongs to
// both ("salmon pink" is pink and orange).
//
// Learned on a live chat: asked for pink, the assistant said the chair did not
// come in pink, because nothing on it was called pink. The customer then found
// a fabric with a seafood name that is very pink.
//
// Kept in step by hand with modules/ai-agent-for-live-chat/lib/shop/swatch-colours.ts:
// the two modules never import each other.
// ---------------------------------------------------------------------------

export type SwatchColour = {
  hex: string
  /** How it looks, in everyday words ("salmon pink", "greyish lilac"). */
  looks: string
  /** The plain colours a customer could call it ("pink", "orange"). */
  families: string[]
}

type Band = { from: number; to: number; pick: (light: number, chroma: number) => { looks: string; families: string[] } }

// Hue bands in degrees. Each names the colour by how light and how strong it
// is, because a light red is pink and a dark orange is brown.
const BANDS: Band[] = [
  { from: 345, to: 365, pick: (l) => (l >= 0.65 ? { looks: 'pink', families: ['pink'] } : l < 0.25 ? { looks: 'burgundy', families: ['red', 'burgundy'] } : { looks: 'red', families: ['red'] }) },
  { from: 5, to: 20, pick: (l, c) => (l >= 0.55 && c < 0.6 ? { looks: 'salmon pink', families: ['pink', 'orange', 'coral', 'salmon'] } : l >= 0.5 ? { looks: 'orange-red', families: ['orange', 'red'] } : { looks: 'rust red', families: ['red', 'orange', 'rust'] }) },
  { from: 20, to: 30, pick: (l) => (l >= 0.65 ? { looks: 'peach', families: ['peach', 'orange', 'pink'] } : { looks: 'orange', families: ['orange'] }) },
  { from: 30, to: 50, pick: () => ({ looks: 'amber', families: ['orange', 'yellow', 'amber', 'mustard'] }) },
  { from: 50, to: 70, pick: (l) => (l < 0.4 ? { looks: 'olive', families: ['olive', 'green', 'brown'] } : { looks: 'yellow', families: ['yellow'] }) },
  { from: 70, to: 100, pick: (l) => (l < 0.35 ? { looks: 'olive green', families: ['olive', 'green'] } : { looks: 'lime green', families: ['green', 'lime'] }) },
  { from: 100, to: 165, pick: (l) => (l < 0.25 ? { looks: 'dark green', families: ['green'] } : l > 0.7 ? { looks: 'mint green', families: ['green', 'mint'] } : { looks: 'green', families: ['green'] }) },
  { from: 165, to: 200, pick: (l) => (l > 0.65 ? { looks: 'aqua', families: ['aqua', 'blue', 'green', 'teal'] } : { looks: 'teal', families: ['teal', 'blue', 'green'] }) },
  { from: 200, to: 240, pick: (l) => (l < 0.25 ? { looks: 'navy blue', families: ['blue', 'navy'] } : l > 0.68 ? { looks: 'light blue', families: ['blue'] } : { looks: 'blue', families: ['blue'] }) },
  { from: 240, to: 290, pick: (l) => (l > 0.6 ? { looks: 'lilac', families: ['purple', 'lilac', 'lavender'] } : l < 0.25 ? { looks: 'dark purple', families: ['purple'] } : { looks: 'purple', families: ['purple'] }) },
  { from: 290, to: 320, pick: (l) => (l > 0.6 ? { looks: 'lilac pink', families: ['purple', 'pink', 'lilac'] } : { looks: 'plum', families: ['purple', 'plum'] }) },
  { from: 320, to: 345, pick: (l) => (l < 0.3 ? { looks: 'plum', families: ['purple', 'red', 'plum'] } : { looks: 'raspberry pink', families: ['pink', 'red'] }) },
]

/** A shade this close to the edge of a band counts as the next one too. */
const BORDER_DEGREES = 6

function bandAt(hue: number): Band {
  const h = hue < 5 ? hue + 360 : hue
  return BANDS.find((band) => h >= band.from && h < band.to) ?? BANDS[0]!
}

function unique(words: string[]): string[] {
  return [...new Set(words)]
}

/**
 * Everyday colour words for an average colour, 0-255 each. Pure.
 * Neutrals first (black, white, grey, cream, brown, tan), then the hue bands;
 * a weak colour is "greyish" and counts as grey as well.
 */
export function describeColour(red: number, green: number, blue: number): { looks: string; families: string[] } {
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const chroma = (max - min) / 255
  const light = (max + min) / 510
  if (chroma < 0.06) {
    if (light < 0.16) return { looks: 'black', families: ['black'] }
    if (light > 0.86) return { looks: 'white', families: ['white'] }
    if (light < 0.3) return { looks: 'charcoal grey', families: ['grey', 'charcoal'] }
    return { looks: light > 0.68 ? 'light grey' : 'grey', families: ['grey'] }
  }
  const delta = max - min
  const raw = max === red ? ((green - blue) / delta) % 6 : max === green ? (blue - red) / delta + 2 : (red - green) / delta + 4
  const hue = (raw * 60 + 360) % 360

  if (hue >= 20 && hue < 75 && light >= 0.65 && chroma < 0.35) {
    return light > 0.78 ? { looks: 'cream', families: ['cream', 'beige'] } : { looks: 'beige', families: ['beige', 'cream'] }
  }
  if (hue >= 5 && hue < 50 && light < 0.38) {
    return { looks: light < 0.2 ? 'dark brown' : 'brown', families: ['brown'] }
  }
  if (hue >= 20 && hue < 50 && chroma < 0.42 && light < 0.65) {
    return { looks: 'tan', families: ['brown', 'beige', 'tan'] }
  }

  const centre = bandAt(hue).pick(light, chroma)
  const either = [bandAt((hue + 360 - BORDER_DEGREES) % 360), bandAt((hue + BORDER_DEGREES) % 360)]
    .flatMap((band) => band.pick(light, chroma).families)
  const tone = light < 0.3 && !/dark|navy|burgundy|plum|olive/.test(centre.looks) ? 'dark ' : light > 0.68 && !/light|pale|pink|lilac|mint|aqua|peach/.test(centre.looks) ? 'pale ' : ''
  // Weak colour reads as greyish - but a dark shade is weak by nature, so it is
  // judged against how strong it could be at that lightness (saturation).
  const saturation = chroma / (1 - Math.abs(2 * light - 1))
  if (chroma < 0.14 && saturation < 0.2) {
    return { looks: `greyish ${centre.looks}`, families: unique(['grey', ...centre.families, ...either]) }
  }
  return { looks: `${tone}${centre.looks}`, families: unique([...centre.families, ...either]) }
}

function toHex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

/** "#C3886E" or "#ccc" as 0-255 parts; null for anything else. */
export function parseHex(value: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())
  if (!match) return null
  const digits = match[1]!.length === 3 ? match[1]!.split('').map((d) => d + d).join('') : match[1]!
  return [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16)) as [number, number, number]
}

const FETCH_TIMEOUT_MS = 5000
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
/** The picture is shrunk to this square and only its middle is averaged, so a
 *  border or label at the edge of a swatch photo does not tint it. */
const SAMPLE_PX = 40
const SAMPLE_MARGIN_PX = 8

/** The average colour of the middle of a picture, ignoring see-through parts. */
async function averageOfPicture(url: string): Promise<[number, number, number] | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!response.ok) return null
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MAX_IMAGE_BYTES) return null
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > MAX_IMAGE_BYTES) return null
  const { data, info } = await sharp(bytes).resize(SAMPLE_PX, SAMPLE_PX, { fit: 'cover' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let red = 0
  let green = 0
  let blue = 0
  let count = 0
  for (let y = SAMPLE_MARGIN_PX; y < info.height - SAMPLE_MARGIN_PX; y++) {
    for (let x = SAMPLE_MARGIN_PX; x < info.width - SAMPLE_MARGIN_PX; x++) {
      const at = (y * info.width + x) * info.channels
      if ((data[at + 3] ?? 255) < 128) continue
      red += data[at] ?? 0
      green += data[at + 1] ?? 0
      blue += data[at + 2] ?? 0
      count++
    }
  }
  return count === 0 ? null : [red / count, green / count, blue / count]
}

/** A swatch as the database holds it: a hex, or a picture's web address. A
 *  relative address is read from the site itself. Null for anything else. */
function swatchSource(swatch: string): { hex: [number, number, number] } | { url: string } | null {
  const hex = parseHex(swatch)
  if (hex) return { hex }
  const value = swatch.trim()
  if (/^https?:\/\//i.test(value)) return { url: value }
  const site = process.env.SITE_URL?.trim()
  if (value.startsWith('/') && !value.startsWith('//') && site) return { url: new URL(value, site).toString() }
  return null
}

const MAX_REMEMBERED = 5000
/** Swatches already read, by what the database holds. A picture's colour does
 *  not change while its address stays the same (a new upload is a new address),
 *  so nothing here expires; it only stops growing. */
const remembered = new Map<string, SwatchColour | null>()

/** One swatch's colour, read once and remembered. Null when it is not a colour
 *  or a picture that can be read. Never throws. */
export async function readSwatch(swatch: string): Promise<SwatchColour | null> {
  if (remembered.has(swatch)) return remembered.get(swatch) ?? null
  let out: SwatchColour | null = null
  try {
    const source = swatchSource(swatch)
    const rgb = !source ? null : 'hex' in source ? source.hex : await averageOfPicture(source.url)
    if (rgb) out = { hex: toHex(...rgb), ...describeColour(...rgb) }
  } catch {
    out = null
  }
  if (remembered.size < MAX_REMEMBERED) remembered.set(swatch, out)
  return out
}

/** Read several at once, a few at a time. */
async function readAll(swatches: string[], parallel = 6): Promise<void> {
  const queue = [...new Set(swatches)].filter((swatch) => !remembered.has(swatch))
  await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await readSwatch(next)
  }))
}

type SwatchRow = { name: string; label: string; swatch: string }

async function tableExists(table: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass(${`public."${table}"`}) IS NOT NULL AS ok`
  return rows[0]?.ok === true
}

// Smallest rendition first: a tiny copy reads as well as the full photograph.
// Read through to_jsonb so an install whose variations or attributes module
// predates those columns is not broken by naming them.
const OPTION_SWATCHES = Prisma.sql`
  SELECT DISTINCT o."name", ov."label",
         COALESCE(to_jsonb(ov)->>'swatch_tiny', to_jsonb(ov)->>'swatch_small', ov."swatch") AS swatch
  FROM "svr_options" o JOIN "svr_option_values" ov ON ov."option_id" = o."id"
  WHERE ov."swatch" IS NOT NULL AND ov."swatch" <> ''`
const ATTRIBUTE_SWATCHES = Prisma.sql`
  SELECT DISTINCT a."name", av."label",
         COALESCE(to_jsonb(av)->>'swatch_tiny', to_jsonb(av)->>'swatch_small', av."swatch") AS swatch
  FROM "pat_attributes" a JOIN "pat_attribute_values" av ON av."attribute_id" = a."id"
  WHERE av."swatch" IS NOT NULL AND av."swatch" <> ''`

async function allSwatchRows(): Promise<SwatchRow[]> {
  const [options, attributes] = await Promise.all([
    (await tableExists('svr_option_values')) ? prisma.$queryRaw<SwatchRow[]>(Prisma.sql`${OPTION_SWATCHES} LIMIT 20000`) : [],
    (await tableExists('pat_attribute_values')) ? prisma.$queryRaw<SwatchRow[]>(Prisma.sql`${ATTRIBUTE_SWATCHES} LIMIT 20000`) : [],
  ])
  return [...options, ...attributes]
}

/** How long the first read of every swatch may hold up a search. The rest are
 *  read in the background and the families fill in on the next look. */
const FIRST_READ_WAIT_MS = 2000
let reading: Promise<void> | null = null

/**
 * The colour families of every swatched option and attribute value, keyed
 * "name|label" in lower case like the Filters families, and whether every
 * swatch has been read yet. Never throws: a site with no swatches has none.
 */
export async function swatchFamilies(): Promise<{ families: Map<string, string[]>; complete: boolean }> {
  const families = new Map<string, string[]>()
  let rows: SwatchRow[] = []
  try {
    rows = await allSwatchRows()
  } catch {
    return { families, complete: true }
  }
  const pending = rows.some((row) => !remembered.has(row.swatch))
  if (pending) {
    reading ??= readAll(rows.map((row) => row.swatch)).finally(() => { reading = null })
    await Promise.race([reading, new Promise((resolve) => setTimeout(resolve, FIRST_READ_WAIT_MS))])
  }
  let complete = true
  for (const row of rows) {
    if (!remembered.has(row.swatch)) {
      complete = false
      continue
    }
    const colour = remembered.get(row.swatch)
    if (!colour) continue
    const key = `${row.name.trim().toLowerCase()}|${row.label.trim().toLowerCase()}`
    families.set(key, unique([...(families.get(key) ?? []), ...colour.families]))
  }
  return { families, complete }
}

/**
 * How each colour of one product looks, for the model: one line per swatched
 * value ("Seat Colour: Bisque looks salmon pink (pink, orange, coral,
 * salmon)"). Empty when the product has no colour swatches.
 */
export async function colourGuideFor(productId: string): Promise<string[]> {
  if (!(await tableExists('svr_option_values'))) return []
  const rows = await prisma.$queryRaw<SwatchRow[]>(Prisma.sql`
    SELECT o."name", ov."label",
           COALESCE(to_jsonb(ov)->>'swatch_tiny', to_jsonb(ov)->>'swatch_small', ov."swatch") AS swatch
    FROM "svr_options" o JOIN "svr_option_values" ov ON ov."option_id" = o."id"
    WHERE o."product_id" = ${productId} AND ov."swatch" IS NOT NULL AND ov."swatch" <> ''
    ORDER BY o."position", ov."position"
    LIMIT 60
  `)
  await readAll(rows.map((row) => row.swatch))
  const lines: string[] = []
  for (const row of rows) {
    const colour = remembered.get(row.swatch)
    if (colour) lines.push(`${row.name}: ${row.label} looks ${colour.looks} (${colour.families.join(', ')})`)
  }
  return lines
}
