// Whether a request for a person says what it is about.
//
// "I want to speak to a human" and "can someone call me back?" say nothing a
// colleague can act on, and very often the assistant could have helped there
// and then. So save_callback refuses a reason that is only
// a request for contact, once per call, and tells the assistant to ask what it is
// about first. A caller who will not say gets their callback on the next try.
//
// Pure, so what counts as "saying what it is about" is pinned by a test. The
// same check lives in ai-agent-for-live-chat (lib/contact-topic.ts): keep them in step.

/** Words that only ask for contact, or name a topic too broadly for a
 *  colleague to act on ("a potential order", "a query"). */
const CONTACT_ONLY_WORDS: ReadonlySet<string> = new Set([
  // who they want
  'human', 'humans', 'person', 'people', 'someone', 'somebody', 'anyone', 'anybody', 'real', 'actual', 'live',
  'colleague', 'colleagues', 'staff', 'team', 'agent', 'advisor', 'adviser', 'representative', 'rep', 'member',
  'manager', 'operator', 'sales', 'salesperson', 'customer', 'service', 'support',
  // asking to be put through or called back
  'speak', 'speaking', 'talk', 'talking', 'chat', 'chatting', 'call', 'calls', 'calling', 'called', 'callback',
  'callbacks', 'ring', 'phone', 'contact', 'contacted', 'touch', 'reach', 'get', 'back', 'reply', 'respond',
  'email', 'emailed', 'hand', 'handed', 'handover', 'over', 'transfer', 'put', 'through', 'fetch', 'connect',
  'wants', 'want', 'wanted', 'would', 'like', 'asked', 'asks', 'asking', 'requested', 'requests', 'request',
  'requesting', 'needs', 'need', 'needed', 'please', 'prefer', 'prefers', 'rather', 'instead', 'not', 'no', 'bot',
  'assistant', 'ai', 'digital', 'robot', 'machine',
  // who is asking
  'visitor', 'caller', 'they', 'them', 'their', 'he', 'she', 'him', 'her', 'i', 'me', 'my', 'we', 'us', 'you',
  // topics too broad to act on
  'potential', 'possible', 'new', 'order', 'orders', 'ordering', 'enquiry', 'enquiries', 'inquiry', 'query',
  'queries', 'question', 'questions', 'something', 'thing', 'things', 'stuff', 'matter', 'issue', 'problem',
  'general', 'help', 'info', 'information', 'details', 'discuss', 'discussing', 'about', 'regarding', 're',
  'purchase', 'buying', 'buy', 'quote', 'quotation', 'price', 'prices', 'pricing', 'account', 'business',
  // filler
  'a', 'an', 'the', 'to', 'with', 'for', 'of', 'on', 'in', 'and', 'or', 'is', 'it', 'its', 'be', 'can', 'could',
  'some', 'any', 'just', 'directly', 'personally', 'soon', 'asap', 'urgently', 'urgent', 'as', 'so',
  'that', 'this', 'there', 'here', 'now', 'again', 'still', 'yes', 'ok', 'okay', 'only', 'at', 'from', 'by',
])

/** True when the text says what the request is about: an order number or other
 *  figure, or at least two words beyond asking for contact. */
export function saysWhatAbout(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  if (words.some((word) => /\d/.test(word))) return true
  return words.filter((word) => word.length > 1 && !CONTACT_ONLY_WORDS.has(word)).length >= 2
}

/** The reply a refused tool gives the model. */
export const ASK_WHAT_ABOUT =
  'Nothing has been done and nobody has been asked: do not say otherwise. First ask what it is about, kindly and in one short sentence, and say you may well be able to help yourself, for example "Of course, what is it about? I may be able to help." If it is something you can help with, help. Call this again only if they still want a person, with what they told you in the reason.'
