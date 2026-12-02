import { prisma } from '@/lib/db/prisma'
import { encryptSecret, tryDecryptSecret } from '@/lib/crypto/secrets'
import { loadElevenLabsKeys } from './ai-keys'
import { ElevenLabsError } from './elevenlabs'
import type { AiCallSettings } from './settings'

// ---------------------------------------------------------------------------
// Fallback ElevenLabs keys.
//
// Credit runs out per ElevenLabs account, so a fallback is a second account,
// with its own agent, tools and post-call webhook. A call is offered to the
// main key first and then to each fallback in turn; the first that connects
// takes it. If none does, the number's forwarding and voicemail take over, as
// they always have.
//
// The KEYS live in the AI module (lib/ai-keys.ts), which owns adding, removing
// and reordering them. What stays here is each fallback account's own state:
// its agent, tools and webhook, in `acall_fallback_keys`, matched to the AI
// module's key BY ID. A key with no state row yet simply has not been set up;
// the row is made the first time setup has something to keep. A state row whose
// key has gone is ignored, and never deleted: it is that account's only record
// of the agent it made.
// ---------------------------------------------------------------------------

export type FallbackKey = {
  id: string
  label: string
  apiKey: string | null
  agentId: string | null
  postCallWebhookId: string | null
  webhookSecret: string | null
  toolIds: Record<string, string>
  syncedHash: string
  syncedAt: Date | null
}

type Row = Record<string, unknown>

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function toolIdMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [name, id] of Object.entries(value as Record<string, unknown>)) {
    if (typeof id === 'string' && id) out[name] = id
  }
  return out
}

/** The AI module's fallback keys, in its order, each with the state this module
 *  holds for that account (none yet for a key never set up). */
export async function listFallbackKeys(): Promise<FallbackKey[]> {
  const [{ fallbacks }, rows] = await Promise.all([
    loadElevenLabsKeys(),
    prisma.$queryRaw<Row[]>`SELECT * FROM "acall_fallback_keys"`,
  ])
  const state = new Map(rows.map((row) => [String(row.id), row]))
  return fallbacks.map((key) => {
    const row = state.get(key.id)
    return {
      id: key.id,
      label: key.label,
      apiKey: key.apiKey,
      agentId: str(row?.agent_id),
      postCallWebhookId: str(row?.post_call_webhook_id),
      webhookSecret: tryDecryptSecret(str(row?.webhook_secret_encrypted)),
      toolIds: toolIdMap(row?.tool_ids),
      syncedHash: str(row?.synced_hash) ?? '',
      syncedAt: row?.synced_at instanceof Date ? row.synced_at : null,
    }
  })
}

/** Kept the moment ElevenLabs hands the signing secret over (shown once). Makes
 *  the account's state row if this is the first thing there is to keep. */
export async function saveFallbackWebhook(id: string, webhookId: string, secret: string): Promise<void> {
  const encrypted = encryptSecret(secret)
  await prisma.$executeRaw`
    INSERT INTO "acall_fallback_keys" ("id", "post_call_webhook_id", "webhook_secret_encrypted")
    VALUES (${id}, ${webhookId}, ${encrypted})
    ON CONFLICT ("id") DO UPDATE SET
      "post_call_webhook_id" = EXCLUDED."post_call_webhook_id",
      "webhook_secret_encrypted" = EXCLUDED."webhook_secret_encrypted"
  `
}

export async function saveFallbackProvisioned(
  id: string,
  state: { agentId: string; toolIds: Record<string, string>; syncedHash: string },
): Promise<void> {
  const toolIds = JSON.stringify(state.toolIds)
  await prisma.$executeRaw`
    INSERT INTO "acall_fallback_keys" ("id", "agent_id", "tool_ids", "synced_hash", "synced_at")
    VALUES (${id}, ${state.agentId}, ${toolIds}::jsonb, ${state.syncedHash}, CURRENT_TIMESTAMP)
    ON CONFLICT ("id") DO UPDATE SET
      "agent_id" = EXCLUDED."agent_id",
      "tool_ids" = EXCLUDED."tool_ids",
      "synced_hash" = EXCLUDED."synced_hash",
      "synced_at" = EXCLUDED."synced_at"
  `
}

// -- choosing who answers -----------------------------------------------------

export type CallCandidate = { id: string; apiKey: string; agentId: string }

/** The main key first, then each fallback that has been set up. */
export function callCandidates(settings: AiCallSettings, fallbacks: FallbackKey[]): CallCandidate[] {
  const out: CallCandidate[] = []
  if (settings.apiKey && settings.agentId) out.push({ id: 'main', apiKey: settings.apiKey, agentId: settings.agentId })
  for (const fallback of fallbacks) {
    if (fallback.apiKey && fallback.agentId) out.push({ id: fallback.id, apiKey: fallback.apiKey, agentId: fallback.agentId })
  }
  return out
}

/** How long a key that ElevenLabs refused is tried last. Long enough that every
 *  call does not spend its ringing time on a key that is out of credit, short
 *  enough that topping it up brings it back within minutes. */
export const COOLDOWN_MS = 5 * 60_000

/** Statuses that mean "this key cannot take calls right now": rejected, out of
 *  credit or plan, forbidden, or over its concurrency limit. */
export function isKeyProblem(error: unknown): boolean {
  return error instanceof ElevenLabsError && [401, 402, 403, 429].includes(error.status)
}

const coolingUntil = new Map<string, number>()

export function markKeyRefused(id: string, now: number = Date.now()): void {
  coolingUntil.set(id, now + COOLDOWN_MS)
}

/** How long a "has credit" or "has none" answer is trusted, so a busy line does
 *  not ask ElevenLabs about the allowance on every call. */
export const CREDIT_CHECK_TTL_MS = 60_000

const creditChecked = new Map<string, { outOfCredit: boolean; at: number }>()

/** Whether a key is known to have no credit left. Unknown counts as "has some":
 *  the call is tried rather than turned away on a guess. */
export async function knownOutOfCredit(
  candidate: CallCandidate,
  check: (apiKey: string) => Promise<boolean | null>,
  now: number = Date.now(),
): Promise<boolean> {
  const cached = creditChecked.get(candidate.id)
  if (cached && now - cached.at < CREDIT_CHECK_TTL_MS) return cached.outOfCredit
  const answer = await check(candidate.apiKey)
  if (answer === null) return false
  creditChecked.set(candidate.id, { outOfCredit: answer, at: now })
  return answer
}

/** Candidates that are not cooling down keep their order and go first; the
 *  cooling ones follow, so a call still has somewhere to go if all are refused. */
export function orderCandidates(
  candidates: CallCandidate[],
  cooling: ReadonlyMap<string, number> = coolingUntil,
  now: number = Date.now(),
): CallCandidate[] {
  const isCooling = (c: CallCandidate) => (cooling.get(c.id) ?? 0) > now
  return [...candidates.filter((c) => !isCooling(c)), ...candidates.filter(isCooling)]
}

/** Every signing secret a finished-call webhook may legitimately use. */
export function webhookSecrets(settings: AiCallSettings, fallbacks: FallbackKey[]): string[] {
  return [settings.webhookSecret, ...fallbacks.map((f) => f.webhookSecret)].filter((s): s is string => !!s)
}

/** Every agent whose finished calls belong to this site. */
export function knownAgentIds(settings: AiCallSettings, fallbacks: FallbackKey[]): string[] {
  return [settings.agentId, ...fallbacks.map((f) => f.agentId)].filter((s): s is string => !!s)
}
