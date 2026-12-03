import { listSiteDomains } from '../../../services/multisite/domain-admin'
import { defineApi, requireActor } from '../../../utils/api'

// The site's addresses and, for ones not live yet, the DNS records to create (manual mode).
export default defineApi((event, ctx) => listSiteDomains(ctx, requireActor(event)))
