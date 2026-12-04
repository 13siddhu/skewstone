// AI access (tokens that belong to a person): the setup snippet, kept out of the .vue file so it tests.
import { currentSiteSlug } from './site-scope'

/**
 * The MCP address for the site the builder is showing: /agent/s/<slug>/mcp. Site #1 has no slug in its builder URL, so
 * on a multisite install its slug comes from the site list (`legacySlug`); a single-site install keeps /agent/mcp.
 */
export function mcpUrl(origin: string, pathname: string, legacySlug: string | null = null): string {
  const slug = currentSiteSlug(pathname) ?? legacySlug
  return `${origin}${slug ? `/agent/s/${slug}/mcp` : '/agent/mcp'}`
}

/** One line for Claude Code. The secret is only ever in memory and on screen, once. */
export function claudeSnippet(url: string, secret: string): string {
  return `claude mcp add --transport http skewstone ${url} --header "Authorization: Bearer ${secret}"`
}
