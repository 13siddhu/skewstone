// Size caps for a plugin package. The theme sheet does not absorb plugin CSS.

/** Gzip bytes, before inflate. */
export const PLUGIN_ARCHIVE_MAX_BYTES = 1024 * 1024

/** Inflated tar, and the sum of file bytes. Stop inflate at this size. */
export const PLUGIN_UNCOMPRESSED_MAX_BYTES = 2 * 1024 * 1024

export const PLUGIN_MAX_FILES = 128

/** Any one file, before the tighter caps below. */
export const PLUGIN_FILE_MAX_BYTES = 256 * 1024

export const PLUGIN_MANIFEST_MAX_BYTES = 64 * 1024

export const PLUGIN_TEMPLATE_MAX_BYTES = 32 * 1024

/**
 * One plugin CSS file. Stays 8 KiB so it fits PLUGIN_CSS_PAGE_MAX_BYTES, the page reserve inside
 * STYLE_MAX_BYTES. A 64 KiB sheet would pass the archive and then fail when the page is drawn.
 */
export const PLUGIN_CSS_MAX_BYTES = 8 * 1024

/** UTF-8 path length after normalisation. */
export const PLUGIN_PATH_MAX_BYTES = 120

/** Path segments, including the file name. `a/b/c/d.html` is 4. */
export const PLUGIN_MAX_DEPTH = 4

export const PLUGIN_MAX_BLOCKS = 32

/** Same-origin visitor scripts a package may list in `scripts`. */
export const PLUGIN_MAX_SCRIPTS = 8

export const PLUGIN_DESCRIBE_MAX = 200
