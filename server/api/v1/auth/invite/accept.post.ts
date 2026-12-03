import { z } from 'zod'
import { acceptInvite } from '../../../../services/auth'
import { acceptSiteInvite } from '../../../../services/multisite/invites'
import { useMultisite } from '../../../../services/multisite/state'
import { defineApi, parseBody } from '../../../../utils/api'

const schema = z.object({ token: z.string().min(10).max(200), name: z.string().trim().min(1).max(100), password: z.string().max(200) })

export default defineApi(async (event, ctx) => {
  const input = await parseBody(event, schema)
  // Multisite: invites to sites other than #1 live in install.db; anything else is a site #1 invite, as before.
  const ms = useMultisite()
  const onSite = ms ? acceptSiteInvite(ms.install, input.token, input.name, input.password) : null
  if (onSite) return { user: onSite }
  const user = acceptInvite(ctx, input.token, input.name, input.password)
  return { user: { id: user.id, name: user.name, email: user.email } }
})
