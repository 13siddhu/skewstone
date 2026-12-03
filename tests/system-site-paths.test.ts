// The System page reports the database of the site being viewed, not always site #1's.
import { describe, expect, it } from 'vitest'
import { systemPaths } from '../server/services/system'

describe('systemPaths', () => {
  const legacy = () => '/data/sitebuilder.db'
  it("uses the request's site paths when a site runtime built the context", () => {
    const paths = { db: '/data/sites/site_abc123/site.db', media: '', root: '' }
    expect(systemPaths({ paths }, legacy)).toEqual({ dbPath: '/data/sites/site_abc123/site.db', dataDir: '/data/sites/site_abc123' })
  })
  it('falls back to the process database, and handles in-memory', () => {
    expect(systemPaths({}, legacy)).toEqual({ dbPath: '/data/sitebuilder.db', dataDir: '/data' })
    expect(systemPaths({}, () => ':memory:')).toEqual({ dbPath: ':memory:', dataDir: '.' })
  })
})
