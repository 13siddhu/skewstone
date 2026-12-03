// The other multisite gate tests (docs/multisite-scoping.md, "Gate tests"). Each becomes a real test file in the phase
// that makes it pass; until then they are listed here as todo so CI stays green and the list stays visible.
import { describe, it } from 'vitest'

describe('multisite gate tests for later phases', () => {
  it.todo('1 isolation (phase 5 rest): publishing, plugins and redirects stay isolated (runtime half is in isolation.test.ts)')
  it.todo('3 hosts (stage 6): tombstoned slugs refused at provisioning (domains and edge are in release-and-edge.test.ts)')
  it.todo('4 identity (stage 6): one session works on every site with that site role (needs /s/<slug>; role-per-site resolution is in can.test.ts)')
  it.todo('6 release (stage 6): two sites publish into separate trees and flip current independently (edge half is in release-and-edge.test.ts)')
  it.todo('7 tokens (stage 6): a token for A is rejected on B; pausing agents on A leaves B running (owner role from install.db is in can.test.ts)')
  it.todo('9 worker (phase 5): jobs for A and B both drain; a throwing handler in A does not delay B')
  it.todo('10 backup (phase 5): restoring A leaves B untouched')
  it.todo('11 csrf and sites (phase 5): writes under /api/v1/s/<slug> need the builder Origin; non-member gets 404')
})
