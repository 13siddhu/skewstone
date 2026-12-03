// Bundle the CLI and the shared plugin checks into one file, with the core version baked in.
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'

const core = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
await build({
  entryPoints: [new URL('./src/cli.ts', import.meta.url).pathname],
  outfile: new URL('./dist/cli.mjs', import.meta.url).pathname,
  bundle: true,
  // css-tree's ESM build loads its JSON data with createRequire at run time; the CJS build can be inlined.
  // The template compiler only needs h() from Vue's runtime core, not the SFC compiler.
  alias: { vue: new URL('../../node_modules/@vue/runtime-core/dist/runtime-core.cjs.prod.js', import.meta.url).pathname, 'css-tree': new URL('../../node_modules/css-tree/cjs/index.cjs', import.meta.url).pathname },
  platform: 'node',
  format: 'esm',
  target: 'node20',
  minify: true,
  legalComments: 'external',
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  define: { __SITEBUILDER_CORE_VERSION__: JSON.stringify(core), 'process.env.NODE_ENV': '"production"' },
})
console.log(`dist/cli.mjs built for core ${core}`)
