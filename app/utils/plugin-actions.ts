// What the Settings, Plugins screen offers. The same can() as the server and the agent gateway (Spencer, 2 Dec 2026):
// editor and up change a plugin's settings and CSS; approver and up install, approve, turn on or off, and remove.
import { can, type Actor } from '#shared/roles'

export function pluginActions(user: Pick<Actor, 'role' | 'isOperator'>): { configure: boolean; install: boolean } {
  return { configure: can(user, 'plugin.configure'), install: can(user, 'plugin.install') }
}
