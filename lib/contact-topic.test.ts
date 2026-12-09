import { describe, expect, it } from 'vitest'
import { saysWhatAbout } from './contact-topic'

describe('saysWhatAbout', () => {
  it('is false for a request for contact and nothing else', () => {
    for (const text of [
      'I\'d like to speak to someone about a potential order',
      'Can I speak to a human please',
      'I want a real person, not a bot',
      'can someone call me back?',
      'Visitor wants a callback',
      'Caller asked to speak to a member of the sales team about an order',
      'General enquiry',
      '',
    ]) expect(saysWhatAbout(text), text).toBe(false)
  })

  it('is true once there is something a colleague can act on', () => {
    for (const text of [
      'Order 10234 arrived damaged',
      'Wants to change the delivery address on their order',
      'A quote for ten desks',
      'Cable trays',
      'Bulk pricing for meeting chairs',
      'Refund for a damaged desk',
    ]) expect(saysWhatAbout(text), text).toBe(true)
  })
})
