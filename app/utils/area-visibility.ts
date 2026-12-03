// Who may open a Settings area: their site role for most, platform operator for install-wide ones (Sites).
import { can, type Action } from '#shared/roles'

export function areaVisible(area: { need: Action; operatorOnly?: boolean }, actor: Parameters<typeof can>[0]): boolean {
  return area.operatorOnly ? !!actor.isOperator : can(actor, area.need)
}
