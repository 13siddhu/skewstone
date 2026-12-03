// The other multisite gate tests (docs/multisite-scoping.md, "Gate tests"). Each becomes a real test file in the phase
// that makes it pass; until then they are listed here as todo so CI stays green and the list stays visible.
import { describe, it } from 'vitest'

describe('multisite gate tests for later phases', () => {
  it.todo('1 isolation (phase 5 rest): publishing, plugins and redirects stay isolated (runtime half is in isolation.test.ts)')
  it.todo('2 can (phase 2): roles by membership; a platform operator has full access; only an operator grants the flag; operator actions audited')
  it.todo('3 hosts (phase 4, rest): reserved and tombstoned slugs refused at provisioning; the generated edge config fails closed (resolver half is in hosts.test.ts)')
  it.todo('4 identity (phase 2): one session works on every site with that site role; removing a membership affects only that site')
  it.todo('5 plugins (phase 3): per-site registries; two versions of one plugin coexist')
  it.todo('6 release and edge (phase 4): separate release trees, site-prefixed cache tags, generated nginx fails closed')
  it.todo('7 tokens (phase 2/5): a token for A is rejected on B; pausing agents on A leaves B running')
  it.todo('9 worker (phase 5): jobs for A and B both drain; a throwing handler in A does not delay B')
  it.todo('10 backup (phase 5): restoring A leaves B untouched')
  it.todo('11 csrf and sites (phase 5): writes under /api/v1/s/<slug> need the builder Origin; non-member gets 404')
})
