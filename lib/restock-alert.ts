import { signUpForRestock } from './back-in-stock'
import type { CallRecord } from './calls'
import { isPlausibleEmail } from './text'

// The handler behind notify_back_in_stock: the shop's own "email me when it is
// back" alert, taken on the phone for a caller who wants something that has
// sold out (back-in-stock.ts does the shop side). Mirrors the chat assistant's
// lib/restock-alert.ts. Every answer is words the model can say or act on (see
// tool-handlers.ts).
//
// The email it leads to goes out later, so nothing is sent now and it does not
// count against the call's email caps. The address is one the caller spelt out
// and confirmed, or the one on an order matched this call.

type Result = Record<string, unknown>

export async function takeRestockAlert(call: CallRecord, input: { productId: string; email: string | null }): Promise<Result> {
  const email = ((input.email ?? '').trim() || call.verifiedContact.email.trim()).toLowerCase()
  if (!email || !isPlausibleEmail(email)) {
    return {
      ok: false,
      message: input.email
        ? 'That email address does not look right. Ask them to say it again slowly, read it back one character at a time, and retry once they confirm.'
        : 'I need an email address to tell them at. Ask for it, read it back one character at a time, and retry once they confirm.',
    }
  }

  let result
  try {
    result = await signUpForRestock(input.productId, email, null)
  } catch {
    return { ok: false, message: 'The alert could not be set up just now. Say so, and offer a callback instead.' }
  }
  if (!result.ok) {
    switch (result.reason) {
      case 'needs_variation':
        return { ok: false, message: `${result.product ?? 'That product'} is sold in options, and the alert is for one of them. Find out which option they want, call get_product with it, and pass that variation's own id.` }
      case 'in_stock':
        return { ok: false, message: `${result.product ?? 'That'} can be ordered now, so there is nothing to wait for. Tell them, and do not say an alert was set up.` }
      default:
        return { ok: false, message: 'That product could not be found. Use the exact id from get_product (a variation\'s own id where it has options).' }
    }
  }
  return {
    ok: true,
    message: `Done: the shop will email them once ${result.product} is back in stock.${result.dueBack ? ` It is due back on ${result.dueBack}.` : ''} Tell them, in a sentence. Never promise the date.`,
  }
}
