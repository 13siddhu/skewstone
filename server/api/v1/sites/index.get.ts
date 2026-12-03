// Multisite stage 6: the sites the signed-in person can switch to. Empty on a single-site install.
import { sitesFor } from '../../../services/multisite/sites'
import { useMultisite } from '../../../services/multisite/state'
import { defineApi, requireActor } from '../../../utils/api'

export default defineApi((event) => {
  const actor = requireActor(event)
  const ms = useMultisite()
  return { sites: ms ? sitesFor(ms.install, actor.id, actor.isOperator) : [] }
})
