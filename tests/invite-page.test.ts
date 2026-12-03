// The invite link (/invite#token=…) has a page, and it opens without signing in.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('invite page', () => {
  it('reads the token from the fragment and posts to the accept API', () => {
    const page = readFileSync('app/pages/invite.vue', 'utf8')
    expect(page).toContain("window.location.hash")
    expect(page).toContain("api('/auth/invite/accept'")
  })
  it('is reachable signed out and is not pulled into a /s/<slug> site', () => {
    expect(readFileSync('app/middleware/auth.global.ts', 'utf8')).toContain("if (to.path === '/invite') return")
    expect(readFileSync('app/middleware/site.global.ts', 'utf8')).toContain("to.path === '/invite'")
  })
})
