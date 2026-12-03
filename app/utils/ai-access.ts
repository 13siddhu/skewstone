// AI access (tokens that belong to a person): the setup snippet, kept out of the .vue file so it tests.
import { currentSiteSlug } from './site-scope'

/** The MCP address for the site the builder is showing: /agent/mcp, or /agent/s/<slug>/mcp for another site. */
export function mcpUrl(origin: string, pathname: string): string {
  const slug = currentSiteSlug(pathname)
  return `${origin}${slug ? `/agent/s/${slug}/mcp` : '/agent/mcp'}`
}

/** One line for Claude Code. The secret is only ever in memory and on screen, once. */
export function claudeSnippet(url: string, secret: string): string {
  return `claude mcp add --transport http skewstone ${url} --header "Authorization: Bearer ${secret}"`
}
