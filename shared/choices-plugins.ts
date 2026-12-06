// Site choices for plugins. Other work adds sibling keys under `choices`, so this object stays on its own.
import { z } from 'zod'

export const pluginChoicesSchema = z
  .object({
    /**
     * When on (the default), the person installing a plugin can allow its external addresses in that install.
     * When off, an operator still has to approve them.
     */
    adminConfirmsOrigins: z.boolean().optional(),
  })
  .strict()

export function readPluginChoices(choices: { plugins?: { adminConfirmsOrigins?: boolean } } | null | undefined): { adminConfirmsOrigins: boolean } {
  return { adminConfirmsOrigins: choices?.plugins?.adminConfirmsOrigins !== false }
}
