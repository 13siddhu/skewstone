#!/usr/bin/env tsx
// Turn off two-factor sign-in for one person. For an operator who is locked out of the builder.
//
//   npm run reset-2fa -- someone@example.org
//
// Clears the encrypted secret on the site user and on the install.db identity, when either exists.
// Prints the email only. SITEBUILDER_DB_PATH is the site file (default .data/sitebuilder.db).
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { openSiteWithInstall } from '../server/services/install-db'
import { resetTwoFactorByEmail } from '../server/services/two-factor'
import { siteIdOfFile } from '../server/services/site-runtime'
import type { ServiceCtx } from '../server/services/context'
import { createDefaultRegistry } from '../shared/blocks/registry'

const fail = (msg: string): never => {
  console.error(msg)
  process.exit(1)
}

const email = process.argv[2]
if (!email || !email.includes('@')) fail('Usage: npm run reset-2fa -- <email>')

const { db } = openSiteWithInstall(process.env.SITEBUILDER_DB_PATH ?? '.data/sitebuilder.db', loadMigrationsFromDir())
const siteId = siteIdOfFile(db)
if (!siteId) fail('This install has no site yet.')
const ctx: ServiceCtx = { db, siteId: siteId!, registry: createDefaultRegistry(), now: () => new Date() }
if (!resetTwoFactorByEmail(ctx, email!)) fail(`No account for ${email}.`)
console.log(`Two-factor sign-in is off for ${email!.trim().toLowerCase()}.`)
