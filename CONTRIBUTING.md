# Contributing

Skewstone is MIT licensed. Inbound equals outbound: contributions are MIT as well. See [LICENSE](LICENSE) and the [code of conduct](CODE_OF_CONDUCT.md).

The repository is `unkn0wn1/skewstone`. The npm package name and some environment variables still say `sitebuilder`.

CI runs typecheck, unit tests, API tests and the e2e suite on every pull request, and `main` only takes changes that pass. Releases are described in [docs/releasing.md](docs/releasing.md). Issues labelled `good first issue` are a good place to start.

## Setup

Needs Node 22 or newer.

```bash
npm install
npm run seed       # .data/sitebuilder.db, an admin, page types, and a sample page
npm run dev        # http://localhost:3000
```

`npm run seed` prints a one-off admin password unless you set `SEED_ADMIN_PASSWORD` (and optionally `SEED_ADMIN_EMAIL`). Change it after signing in.

## Gates

Run these before a pull request:

```bash
npm run typecheck
npm test
npm run test:api
SITEBUILDER_AGENT_GATEWAY=1 npx playwright test
npm --prefix docs-site run build
```

`npm test` includes `tests/sections-golden.test.ts`. Those fixtures must stay byte-identical. Do not regenerate them to hide a renderer change.

Playwright does not start a server. Build, then start a seeded one on `http://127.0.0.1:3010` (the default `baseURL`) with the script CI uses, and point the suite at its site folder:

```bash
npm run build
scripts/e2e-server.sh .data/e2e &
SITEBUILDER_SITE_ROOT=$PWD/.data/e2e/site SITEBUILDER_AGENT_GATEWAY=1 npx playwright test
```

The suite expects a fresh database each run (delete `.data/e2e` first). Set `BASE_URL` (and `PORT` for the script) to use another port. The sign-in is `admin@example.org` / `sb-demo-pass-17`.

Secret scanning, from a checkout that has the tool:

```bash
gitleaks detect --source . --log-opts="origin/main..HEAD" --redact
gitleaks dir . --redact
```

## Commits and pull requests

Keep commits small and about one change. Open a pull request to `main`. Do not force-push `main`.

Locked decisions go in `docs/decisions/` as a new ADR, or as an amendment on the record they change. Do not quietly contradict an accepted ADR.

## Secrets

Do not put secrets in git, issues, or logs. That includes API keys, Cloudflare tokens, Access audience tags, tunnel credentials, `SITEBUILDER_SECRET_KEY`, and backup encryption keys.

The public demo password `skewstone-demo` is not a secret. It is printed on the marketing page on purpose. Do not treat it as a credential to hide, and do not reuse it anywhere else.

## Official plugins

Only maintainers sign official plugins. The private signing key is never committed and never placed on the public demo host. Contributors do not need it to open a pull request. Maintainers make a key with `npm run plugin-keygen` (the private key is written to a path outside this repository and is never printed). Do not invent a key or add one to this repo.
