import { eq } from 'drizzle-orm'
import { sites, users } from '../../../db/schema'
import { primaryHostOf } from '../../../services/site-host'
import { sitesFor } from '../../../services/multisite/sites'
import { useMultisite } from '../../../services/multisite/state'
import { defineApi, requireActor } from '../../../utils/api'
import { accessOf } from '../../../services/people-access'

export default defineApi((event, ctx) => {
  const actor = requireActor(event)
  const user = ctx.db.select().from(users).where(eq(users.id, actor.id)).get()!
  const ms = useMultisite()
  const site = ctx.db.select({ name: sites.name }).from(sites).where(eq(sites.id, ctx.siteId)).get()
  return {
    user: { id: user.id, name: user.name, email: user.email, ...(accessOf(ctx, user.id) ?? { role: 'none' as const, isOperator: false }) },
    // The live link: install.db's primary address on a multisite install (a confirmed custom domain, else the built-in one).
    site: { name: site?.name ?? 'Site', primaryDomain: primaryHostOf(ctx) },
    // Multisite stage 6: the sites this person can switch to (all active sites for a platform operator).
    sites: ms ? sitesFor(ms.install, actor.id, actor.isOperator) : undefined,
  }
})
