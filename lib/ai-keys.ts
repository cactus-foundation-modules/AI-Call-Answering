import { getAiKeyStatus, listAiKeys, type AiKeyEntry, type AiKeyStatus } from '@/modules/ai/lib/keys'

// ---------------------------------------------------------------------------
// Where this module's API keys come from: the AI module, and only the AI
// module. SERVER ONLY (it returns decrypted keys).
//
// ElevenLabs holds a primary and fallbacks, in order. The primary is the first
// key that can be read; every other entry follows it as a fallback. The AI
// module keeps each fallback under the id this module's own per-account state
// row (`acall_fallback_keys`) already used, so agent, tools and webhook line up
// by id (see lib/fallback-keys.ts).
//
// A failure to read keys is logged and treated as "no key": a call then falls
// back to the number's forwarding and voicemail, exactly as it does for a site
// with no key set, instead of the whole handler throwing.
// ---------------------------------------------------------------------------

export type ElevenLabsKeys = {
  main: { apiKey: string; fromEnv: boolean } | null
  /** Every other ElevenLabs key, in order. `apiKey` is null for one that is
   *  saved but cannot be read on this install. */
  fallbacks: AiKeyEntry[]
}

/** Pure split of the AI module's ElevenLabs list into the main key and the rest. */
export function splitElevenLabsKeys(entries: AiKeyEntry[]): ElevenLabsKeys {
  const primary = entries.find((entry) => entry.apiKey)
  if (!primary || !primary.apiKey) return { main: null, fallbacks: entries }
  return {
    main: { apiKey: primary.apiKey, fromEnv: primary.fromEnv },
    fallbacks: entries.filter((entry) => entry !== primary),
  }
}

export async function loadElevenLabsKeys(): Promise<ElevenLabsKeys> {
  try {
    return splitElevenLabsKeys(await listAiKeys('elevenlabs'))
  } catch (error) {
    console.error('[ai-call-answering] could not read the ElevenLabs keys', error)
    return { main: null, fallbacks: [] }
  }
}

export async function loadOpenAiKey(): Promise<{ apiKey: string | null; fromEnv: boolean }> {
  try {
    const primary = (await listAiKeys('openai')).find((entry) => entry.apiKey)
    return { apiKey: primary?.apiKey ?? null, fromEnv: !!primary?.fromEnv }
  } catch (error) {
    console.error('[ai-call-answering] could not read the OpenAI key', error)
    return { apiKey: null, fromEnv: false }
  }
}

export type KeysSummary = {
  elevenlabs: AiKeyStatus
  openai: AiKeyStatus
}

/** What the settings screen may say about the keys: never the keys. */
export async function loadKeysSummary(): Promise<KeysSummary> {
  const empty: AiKeyStatus = { configured: false, fromEnv: false, hint: null, count: 0 }
  try {
    const status = await getAiKeyStatus()
    return { elevenlabs: status.elevenlabs, openai: status.openai }
  } catch (error) {
    console.error('[ai-call-answering] could not read the key status', error)
    return { elevenlabs: empty, openai: empty }
  }
}
