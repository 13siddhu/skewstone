# How to release an official plugin update (pack, sign, publish, reinstall)

**Type:** how-to. The format, trust rules and key handling are in [plugins.md](../plugins.md) (reference) and
[ADR 0020](../decisions/0020-plugins.md) (decision). This page is the release routine.

The rule that matters: **plugins are installed per site, and an update is a reinstall.** After every plugin
release, remove the old version and install the new one on each site that uses it (and rebuild the demo's golden
snapshot). There is no shared plugin library, and on a multisite install each site has its own copy and version ([ADR 0021](../decisions/0021-multisite.md)).

## You need

- The signing key on your own machine (never in the repository, CI or a server):
  `SITEBUILDER_PLUGIN_SIGNING_KEY=/path/outside/the/repo`. Make one once with `npx tsx scripts/plugin-keygen.ts`;
  its public key must be in `shared/plugins/keys.ts`.
- A checkout of this repository.

## 1. Change the package and bump the version

Edit `plugins/official/<id>/` (manifest, templates, CSS, assets). Bump `version` in `plugin.json`. If a block's
props changed shape, bump that block's `v` and add a migration (`rename`, `delete`, `set`); a downgrade is refused.

## 2. Test

```bash
npx vitest run tests/plugins*.test.ts
```

## 3. Build the signed repository

```bash
SITEBUILDER_PLUGIN_SIGNING_KEY=/path/outside/the/repo npx tsx scripts/plugin-repo-build.ts \
  --source plugins/official --out /tmp/plugin-repo
```

This packs every package in `plugins/official/`, signs each archive and the index, and writes `index.json`,
`index.json.sig`, `index.html` and `packages/<id>/<version>/...`. Sign one archive by hand with
`scripts/plugin-pack.ts` then `scripts/plugin-sign.ts` (see [plugins.md, Pack and sign](../plugins.md#pack-and-sign)).

## 4. Publish to plugins.skewstone.com

Copy the output to the plugins host's tree (`/srv/skewstone/plugins` on the Skewstone edge), keeping the previous
tree beside it for rollback:

```bash
rsync -a --delete /tmp/plugin-repo/ edge:/srv/skewstone/plugins.next/
ssh edge 'cd /srv/skewstone && mv plugins plugins.prev-$(date +%Y%m%d-%H%M%S) && mv plugins.next plugins'
```

Check `https://plugins.skewstone.com/index.json` shows the new version.

## 5. Reinstall on every site that uses it

In each site: **Settings, Plugins**. Remove the old version, then **Add from the Skewstone repository** and install
the new one. Sections already on pages keep their content (migrations run forward on read). Republish pages that
use the plugin if you want the live HTML updated straight away.

For the public demo, rebuild the golden snapshot so new visitors get the new version:
see [how-to/demo-mode.md](demo-mode.md#rebuild-the-golden-snapshot).

## Roll back

Put the previous `plugins.prev-*` tree back on the plugins host, and reinstall the previous version on the sites
that took the new one.
