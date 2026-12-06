// The install-level database (install.db, ADR 0021). Small, separate from any site file, and created by phase 1 of
// multisite. Its migrations live in code rather than as Nitro server assets so the CLI, the tests and the server all
// load the same list without a second asset directory. Same runner and rules as the site file: additive, re-runnable.
import type { MigrationFile } from './migrate'

export const INSTALL_MIGRATIONS: MigrationFile[] = [
  {
    name: '0000_install.sql',
    sql: `
CREATE TABLE identities (
  id text PRIMARY KEY NOT NULL,
  email text NOT NULL,
  name text NOT NULL,
  password_hash text,
  status text NOT NULL CHECK (status IN ('invited', 'active', 'deactivated')),
  platform_operator integer NOT NULL DEFAULT 0,
  created_at text NOT NULL,
  last_login_at text
);
--> statement-breakpoint
CREATE UNIQUE INDEX identities_email ON identities (email);
--> statement-breakpoint
CREATE TABLE sites (
  id text PRIMARY KEY NOT NULL,
  slug text NOT NULL,
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('provisioning', 'active', 'archived', 'deleted')),
  storage_ref text NOT NULL CHECK (storage_ref IN ('legacy', 'v2')),
  template_id text,
  created_at text NOT NULL,
  deleted_at text,
  last_published_at text,
  primary_host text
);
--> statement-breakpoint
CREATE UNIQUE INDEX sites_slug ON sites (slug);
--> statement-breakpoint
CREATE TABLE memberships (
  identity_id text NOT NULL REFERENCES identities(id),
  site_id text NOT NULL REFERENCES sites(id),
  role text NOT NULL CHECK (role IN ('publisher', 'editor', 'admin')),
  status text NOT NULL CHECK (status IN ('invited', 'active', 'removed')),
  invited_by text,
  created_at text NOT NULL,
  PRIMARY KEY (identity_id, site_id)
);
--> statement-breakpoint
CREATE INDEX memberships_site ON memberships (site_id);
--> statement-breakpoint
CREATE TABLE sessions (
  id text PRIMARY KEY NOT NULL,
  identity_id text NOT NULL REFERENCES identities(id),
  created_at text NOT NULL,
  last_seen_at text NOT NULL,
  expires_at text NOT NULL
);
--> statement-breakpoint
CREATE INDEX sessions_identity ON sessions (identity_id);
--> statement-breakpoint
CREATE TABLE auth_tokens (
  id text PRIMARY KEY NOT NULL,
  identity_id text NOT NULL REFERENCES identities(id),
  site_id text REFERENCES sites(id),
  purpose text NOT NULL CHECK (purpose IN ('invite', 'reset')),
  created_at text NOT NULL,
  expires_at text NOT NULL,
  used_at text
);
--> statement-breakpoint
CREATE TABLE domains (
  id text PRIMARY KEY NOT NULL,
  site_id text NOT NULL REFERENCES sites(id),
  hostname text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('builtin', 'custom')),
  role text NOT NULL CHECK (role IN ('primary', 'redirect')),
  status text NOT NULL CHECK (status IN ('pending', 'verifying', 'active', 'failed', 'removed')),
  verification text,
  cert_status text,
  edge_ref text,
  created_at text NOT NULL,
  verified_at text
);
--> statement-breakpoint
CREATE UNIQUE INDEX domains_active_hostname ON domains (hostname) WHERE status = 'active';
--> statement-breakpoint
CREATE INDEX domains_site ON domains (site_id);
--> statement-breakpoint
CREATE TABLE slug_tombstones (
  slug text PRIMARY KEY NOT NULL,
  released_at text NOT NULL
);
--> statement-breakpoint
CREATE TABLE trusted_keys (
  id text PRIMARY KEY NOT NULL,
  publisher text NOT NULL,
  public_key text NOT NULL,
  official integer NOT NULL DEFAULT 0,
  created_at text NOT NULL
);
--> statement-breakpoint
CREATE TABLE install_settings (
  key text PRIMARY KEY NOT NULL,
  value text NOT NULL,
  updated_at text NOT NULL
);
--> statement-breakpoint
CREATE TABLE audit_events (
  id integer PRIMARY KEY AUTOINCREMENT,
  at text NOT NULL,
  actor_identity_id text,
  site_id text,
  action text NOT NULL,
  detail text NOT NULL DEFAULT '{}'
);
--> statement-breakpoint
CREATE TABLE schema_versions (
  site_id text PRIMARY KEY NOT NULL REFERENCES sites(id),
  schema_version text NOT NULL,
  migrated_at text NOT NULL,
  last_error text
);
`,
  },
  {
    // Install-wide backups (ADR 0028): one row per run, ok, failed or skipped, with the reason.
    name: '0001_backup_runs.sql',
    sql: `
CREATE TABLE backup_runs (
  id text PRIMARY KEY NOT NULL,
  started_at text NOT NULL,
  finished_at text,
  state text NOT NULL CHECK (state IN ('running', 'ok', 'failed', 'skipped')),
  reason text,
  path text,
  bytes integer,
  files integer,
  encrypted integer NOT NULL DEFAULT 0,
  trigger text NOT NULL
);
--> statement-breakpoint
CREATE INDEX backup_runs_started ON backup_runs (started_at);
`,
  },
  {
    // Optional TOTP two-factor sign-in, same ciphertext column as the site file's users.totp.
    name: '0002_totp.sql',
    sql: `
ALTER TABLE identities ADD totp text;
`,
  },
]
