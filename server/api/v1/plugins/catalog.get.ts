import { readComponentDefaults } from '../../../services/components'
import { pluginCatalog } from '../../../services/plugins/catalog'
import { defineApi, requireActor } from '../../../utils/api'

/** Any signed-in user. Not plugin.install: the picker needs the catalog, and install stays on the settings routes.
 *  `defaults` are the site's default props per section type, laid over a type's sample when a section is added. */
export default defineApi((event, ctx) => {
  requireActor(event)
  return { blocks: pluginCatalog(ctx.registry), defaults: readComponentDefaults(ctx) }
})
