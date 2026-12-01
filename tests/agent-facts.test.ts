// What an agent change is made of (shared/agent/rules.ts). The rule engine that used to live there was removed on
// 2 Dec 2026 (a token is its owner); these are the facts that are left.
import { describe, expect, it } from 'vitest'
import { MONEY_BLOCK_TYPES, isMoneyBlockType, isNeverBlockType } from '../shared/agent/rules'

describe('agent change facts', () => {
  it('knows the never-list and the money sections', () => {
    expect(isNeverBlockType('DonationEmbed')).toBe(true)
    expect(isNeverBlockType('Embed')).toBe(true)
    expect(isNeverBlockType('RichText')).toBe(false)
    expect(isMoneyBlockType('ImpactTiers')).toBe(true)
    expect(isMoneyBlockType('MatchBanner')).toBe(true)
    expect(isMoneyBlockType('MatchThermometer')).toBe(true)
    expect(isMoneyBlockType('Hero')).toBe(false)
    expect([...MONEY_BLOCK_TYPES]).toEqual(['ImpactTiers', 'DonationProgress', 'MatchBanner', 'MatchThermometer'])
  })
})
