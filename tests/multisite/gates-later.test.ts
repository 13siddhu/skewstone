// The other multisite gate tests (docs/multisite-scoping.md, "Gate tests"). Each becomes a real test file in the phase
// that makes it pass; until then they are listed here as todo so CI stays green and the list stays visible.
import { describe, it } from 'vitest'

describe('multisite gate tests for later phases', () => {
  it.todo('1 isolation (phase 5 rest): publishing, plugins and redirects stay isolated (runtime half is in isolation.test.ts)')
})
