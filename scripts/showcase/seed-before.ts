// Seed the untouched "before" copy of the Riverside base, for side-by-side shots.
//   tsx scripts/showcase/seed-before.ts <dataDir>
import { buildDemoGolden } from '../../server/services/demo-golden'
const out = process.argv[2]
if (!out) throw new Error('Usage: tsx scripts/showcase/seed-before.ts <dataDir>')
console.log('seeded', await buildDemoGolden(out, { readOnly: false }))
