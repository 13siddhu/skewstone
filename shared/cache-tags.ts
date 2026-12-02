// Cloudflare cache tags are per site (docs/multisite-scoping.md, ADR 0021). A tag is "<site id>:<tag>", so a purge
// for one site never clears another site that shares the Cloudflare zone. The logical tags (`shell`,
// `page-<id>`, `media`) are what the publisher and the jobs talk about; this is the one place they gain the prefix.
// The same function names the tag in the Cache-Tag response header (cache-tags.map) and in the purge call.

export function cacheTag(siteId: string, tag: string): string {
  const prefix = `${siteId}:`
  return tag.startsWith(prefix) ? tag : `${prefix}${tag}`
}

export function cacheTags(siteId: string, tags: readonly string[]): string[] {
  return tags.map((t) => cacheTag(siteId, t))
}
