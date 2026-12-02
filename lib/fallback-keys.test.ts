import { describe, expect, it, vi } from 'vitest'

const { listAiKeys, queryRaw } = vi.hoisted(() => ({ listAiKeys: vi.fn(), queryRaw: vi.fn() }))

vi.mock('@/lib/db/prisma', () => ({ prisma: { $queryRaw: queryRaw } }))
vi.mock('@/lib/crypto/secrets', () => ({ encryptSecret: (v: string) => v, tryDecryptSecret: (v: string | null) => v }))
vi.mock('@/modules/ai/lib/keys', () => ({ listAiKeys, getAiKeyStatus: vi.fn() }))

import { ElevenLabsError } from './elevenlabs'
import {
  COOLDOWN_MS,
  callCandidates,
  isKeyProblem,
  knownOutOfCredit,
  knownAgentIds,
  listFallbackKeys,
  orderCandidates,
  webhookSecrets,
  type FallbackKey,
} from './fallback-keys'
import type { AiCallSettings } from './settings'

const settings = { apiKey: 'main-key', agentId: 'agent-main', webhookSecret: 'secret-main' } as AiCallSettings

function fallback(id: string, over: Partial<FallbackKey> = {}): FallbackKey {
  return {
    id, label: id, apiKey: `${id}-key`, agentId: `agent-${id}`, postCallWebhookId: `wh-${id}`,
    webhookSecret: `secret-${id}`, toolIds: {}, syncedHash: '', syncedAt: null, ...over,
  }
}

describe('callCandidates', () => {
  it('puts the main key first and skips fallbacks that are not set up', () => {
    const out = callCandidates(settings, [fallback('a'), fallback('b', { agentId: null })])
    expect(out.map((c) => c.id)).toEqual(['main', 'a'])
  })

  it('lets a fallback answer when the main key has gone', () => {
    const out = callCandidates({ ...settings, apiKey: null }, [fallback('a')])
    expect(out.map((c) => c.id)).toEqual(['a'])
  })

  it('is empty with nothing set up', () => {
    expect(callCandidates({ ...settings, agentId: null }, [])).toEqual([])
  })
})

describe('orderCandidates', () => {
  const candidates = callCandidates(settings, [fallback('a'), fallback('b')])

  it('keeps the order when nothing is cooling', () => {
    expect(orderCandidates(candidates, new Map(), 1000).map((c) => c.id)).toEqual(['main', 'a', 'b'])
  })

  it('moves a refused key to the back until the cooldown ends', () => {
    const cooling = new Map([['main', 1000 + COOLDOWN_MS]])
    expect(orderCandidates(candidates, cooling, 1000).map((c) => c.id)).toEqual(['a', 'b', 'main'])
    expect(orderCandidates(candidates, cooling, 1000 + COOLDOWN_MS + 1).map((c) => c.id)).toEqual(['main', 'a', 'b'])
  })
})

describe('isKeyProblem', () => {
  it('is true for credit, auth and rate refusals only', () => {
    for (const status of [401, 402, 403, 429]) expect(isKeyProblem(new ElevenLabsError('x', status))).toBe(true)
    for (const status of [0, 404, 422, 500]) expect(isKeyProblem(new ElevenLabsError('x', status))).toBe(false)
    expect(isKeyProblem(new Error('x'))).toBe(false)
  })
})

describe('webhook trust', () => {
  it('accepts every account\'s secret and agent', () => {
    const fallbacks = [fallback('a'), fallback('b', { webhookSecret: null, agentId: null })]
    expect(webhookSecrets(settings, fallbacks)).toEqual(['secret-main', 'secret-a'])
    expect(knownAgentIds(settings, fallbacks)).toEqual(['agent-main', 'agent-a'])
  })
})

describe('knownOutOfCredit', () => {
  const candidate = { id: 'credit-test', apiKey: 'k', agentId: 'a' }
  it('trusts a recent answer and does not ask again', async () => {
    let asked = 0
    const check = async () => { asked += 1; return true }
    expect(await knownOutOfCredit(candidate, check, 1_000)).toBe(true)
    expect(await knownOutOfCredit(candidate, check, 2_000)).toBe(true)
    expect(asked).toBe(1)
  })
  it('tries the call when the allowance cannot be read', async () => {
    expect(await knownOutOfCredit({ ...candidate, id: 'unknown' }, async () => null)).toBe(false)
  })
})

describe('listFallbackKeys', () => {
  const entry = (id: string, apiKey: string | null, label = '') => ({ id, label, apiKey, fromEnv: false })

  it('takes the keys from the AI module and the agent state from this module, matched by id', async () => {
    listAiKeys.mockResolvedValue([entry('main', 'k-main'), entry('a', 'k-a', 'Second account'), entry('b', 'k-b')])
    queryRaw.mockResolvedValue([
      { id: 'a', agent_id: 'agent-a', post_call_webhook_id: 'wh-a', webhook_secret_encrypted: 'secret-a', tool_ids: { t: '1' }, synced_hash: 'h', synced_at: new Date(0) },
      // A key that has gone from the AI module: ignored, never listed.
      { id: 'gone', agent_id: 'agent-gone', post_call_webhook_id: 'wh-gone', webhook_secret_encrypted: 'secret-gone', tool_ids: {}, synced_hash: '', synced_at: null },
    ])
    const out = await listFallbackKeys()
    expect(out.map((f) => f.id)).toEqual(['a', 'b'])
    expect(out[0]).toMatchObject({ label: 'Second account', apiKey: 'k-a', agentId: 'agent-a', postCallWebhookId: 'wh-a', webhookSecret: 'secret-a', toolIds: { t: '1' }, syncedHash: 'h' })
    expect(out[1]).toMatchObject({ apiKey: 'k-b', agentId: null, postCallWebhookId: null, webhookSecret: null, toolIds: {}, syncedHash: '', syncedAt: null })
  })

  it('has no fallbacks when only a main key exists, and none when the AI module cannot be read', async () => {
    queryRaw.mockResolvedValue([])
    listAiKeys.mockResolvedValue([entry('main', 'k-main')])
    expect(await listFallbackKeys()).toEqual([])
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    listAiKeys.mockRejectedValue(new Error('no table'))
    expect(await listFallbackKeys()).toEqual([])
    quiet.mockRestore()
  })
})
