// What the Settings, Plugins screen offers. The same can() as the server and the agent gateway (Spencer, 2 Dec 2026):
// editor and up change a plugin's settings and CSS; admin only installs, approves, turns on or off, and removes.
import { can, type Actor } from '#shared/roles'

export function pluginActions(user: Pick<Actor, 'role' | 'isOperator'>): { configure: boolean; install: boolean } {
  return { configure: can(user, 'plugin.configure'), install: can(user, 'plugin.install') }
}
