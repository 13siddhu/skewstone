/** Public URL of a script file shipped in a plugin package. Render, release and the install check use this string. */
export function pluginScriptSrc(pluginId: string, archivePath: string): string {
  return `/plugins/${pluginId}/${archivePath}`
}
