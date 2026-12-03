import { deleteCookie, getCookie } from 'h3'
import { revokeSession } from '../../../services/auth'
import { revokeInstallSession } from '../../../services/multisite/install-sessions'
import { useMultisite } from '../../../services/multisite/state'
import { defineApi, SESSION_COOKIE } from '../../../utils/api'

export default defineApi((event, ctx) => {
  const token = getCookie(event, SESSION_COOKIE)
  if (token) {
    const ms = useMultisite()
    if (ms) revokeInstallSession(ms.install, token)
    else revokeSession(ctx, token)
  }
  deleteCookie(event, SESSION_COOKIE, { path: '/' })
  return { ok: true }
})
