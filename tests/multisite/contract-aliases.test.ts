// Contract step (ADR 0021 phase 7): un-prefixed agent URLs are refused once multisite is on, with the new address.
import { describe, expect, it } from 'vitest'
import { unprefixedAgentRefusal } from '../../server/services/multisite/aliases'

const on = { multisite: true, siteRouted: false, legacySlug: 'riverside-community-pantry' }

describe('un-prefixed agent URLs after the contract step', () => {
  it('refuses /agent/mcp and /agent/v1 with the site-scoped address', () => {
    expect(unprefixedAgentRefusal('/agent/mcp', on)).toMatchObject({ status: 410, body: { error: { message: expect.stringContaining('/agent/s/riverside-community-pantry/mcp') } } })
    expect(unprefixedAgentRefusal('/agent/v1/pages?x=1', on)?.body.error.message).toContain('/agent/s/riverside-community-pantry/v1')
  })

  it('leaves site-scoped requests, other paths and single-site installs alone', () => {
    expect(unprefixedAgentRefusal('/agent/mcp', { ...on, siteRouted: true })).toBeNull()
    expect(unprefixedAgentRefusal('/agent/mcp', { ...on, multisite: false })).toBeNull()
    expect(unprefixedAgentRefusal('/agent/mcpx', on)).toBeNull()
    expect(unprefixedAgentRefusal('/api/v1/pages', on)).toBeNull()
  })
})
