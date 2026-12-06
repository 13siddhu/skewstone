# create-skewstone-plugin

Start a Skewstone site builder plugin: a folder with a valid manifest, a template, scoped CSS and a README, ready to check and pack.

```sh
npx create-skewstone-plugin acme-note --block Note --category Text
cd acme-note
npx create-skewstone-plugin check . --pack ../acme-note.tgz
```

## Commands

- `create-skewstone-plugin <dir> [options]` creates `<dir>` (it must be empty or missing). The folder name becomes the plugin id unless you pass `--id`.
  - `--id`, `--name`, `--block` (capitalised type, default `Note`), `--label`, `--description`
  - `--category`: one of `Headers`, `Text`, `Media`, `Lists`, `Calls to action`, `Embeds` (quote the two-word one: `--category "Calls to action"`)
  - `--heading`: an optional Add-panel heading of its own (core 0.1.1 or newer)
- `create-skewstone-plugin check <dir> [--pack <file.tgz>]` runs the manifest, template and CSS checks. With `--pack` it writes the archive and prints its content hash.

## Scripts and limits

A package may list `scripts` (up to 8 `.js` files, for example `assets/widget.js`) and `csp.script` https origins. `check` reads `.js` files. The builder does not run them. On a self-installed package, the person installing has to confirm that it may run its own JavaScript on the public site. An Official signature is that confirmation.

A package may have 32 blocks and 128 files. One CSS file stays 8 KiB, because a published page only reserves 8 KiB for plugin CSS. The archive stays 1 MiB gzip.

## What it does not do

- It never signs. A package you upload installs as **Self-installed**. Official signing happens offline, by the maintainer.
- The full test render runs when the builder installs the archive (Settings, Plugins). This tool runs the static checks only.

The checks are the same code the builder uses, built for the core version printed by `check`. See `docs/plugins.md` in the Skewstone repository for the manifest format.

## License

MIT
