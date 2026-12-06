// Generic iframe hosts. Defaults are applied when the policy is read, so a site that never sets them stays closed.
import { z } from 'zod'

/** Exact hostnames, such as example.org. No scheme, path, port, or wildcard. */
export const EMBED_HOST_MAX = 30

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

const hostname = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => HOSTNAME.test(value), { message: 'Use a hostname like example.org, with no https://.' })

export const embedChoicesSchema = z.object({
  /** Hosts a generic iframe may use. Empty until an admin adds some. */
  embedHosts: z.array(hostname).max(EMBED_HOST_MAX).optional(),
  /** When on, a generic iframe may use any https host. http, javascript and data stay refused. */
  embedAnyHost: z.boolean().optional(),
})

export type EmbedChoices = z.infer<typeof embedChoicesSchema>

export interface EmbedHostPolicy {
  embedHosts: string[]
  embedAnyHost: boolean
}

/** Defaults fill anything the site has not set. A broken value falls back rather than throwing. */
export function readEmbedChoices(choices: { embedHosts?: unknown; embedAnyHost?: unknown } | null | undefined): EmbedHostPolicy {
  const hosts = z.array(hostname).max(EMBED_HOST_MAX).safeParse(choices?.embedHosts ?? [])
  const anyHost = z.boolean().safeParse(choices?.embedAnyHost)
  return {
    embedHosts: hosts.success ? [...new Set(hosts.data)] : [],
    embedAnyHost: anyHost.success ? anyHost.data : false,
  }
}
