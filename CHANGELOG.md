# Changelog

All notable changes to `raw_cli` are documented here.

## 2.0.1

### Added

- `raw create ./` (and `raw create .`) scaffolds into the current working
  directory and derives the project name from the directory.
- `npx raw_cli` works without a global install; the package exposes both the
  `raw` and `raw_cli` bin names.
- Uploads capability now supports Fastify, Hono, and NestJS in addition to
  Express, and `raw add uploads` wires routes/modules automatically.

### Fixed

- `raw create` no longer requires a separate directory when scaffolding in
  place, and `.git` / `.DS_Store` are ignored during the empty-directory check.
- `raw add auth` / `raw add rawly` / `raw add uploads` now patch the HTTP app or
  Nest module automatically instead of leaving manual wiring warnings.
- Hono uploads use `c.req.parseBody()` and static file serving; Fastify uploads
  use `@fastify/multipart`; NestJS uploads use `FileInterceptor`.

### CI/CD

- `Publish` workflow runs on `v*` tags, GitHub releases, and manual dispatch.
- `CI` workflow publishes automatically from `main` when the package version is
  not already on npm, with a version check to keep runs idempotent.

## 2.0.0

The `raunak` binary is now `raw`. This is a ground-up rewrite focused on
plan/apply safety, lifecycle commands, and AI/MCP integration.

### Added

- `raw create` with `api`, `web`, `fullstack`, `monorepo`, and `saas` presets.
- `raw create ./` scaffolds into the current working directory and derives the
  project name from the directory.
- `npx raw_cli` works without a global install; the package also exposes the
  `raw_cli` bin alias.
- Backend stacks: Express, Fastify, Hono, NestJS.
- Frontend stacks: Next.js, React, Vue, Nuxt, Angular, SvelteKit, Astro.
- RawLib data layer with PostgreSQL, MongoDB, and SQLite adapter classes.
- Optional auth, Rawly intents, uploads, Docker, CI, and tests capabilities.
- Clean-architecture resource generator with DTOs, use cases, repositories,
  routes, tests, and optional frontend files.
- `.raw/project.json` manifest and `.raw/generated.json` content hashes.
- `raw init`, `raw add`, `raw remove`, `raw generate`, `raw doctor`, `raw diff`,
  `raw inspect`, `raw verify`, `raw upgrade`, `raw list`, and `raw info`.
- `raw ai` deterministic request planning.
- `raw g rules` for AGENTS.md, CLAUDE.md, Cursor, and Copilot rules.
- `raw context` for compact Markdown/JSON LLM context.
- `raw mcp` stdio MCP server with plan/apply tools.
- `raw migrate` for v1 `raunak` projects.
- `--dry-run`, `--json`, `--force`, and `--yes` across commands.
- Monorepo presets use npm workspaces and Turborepo; pnpm adds a workspace file.

### Changed

- Package is now ESM and requires Node.js >= 22.
- Build output is produced with `tsup`; linting uses Biome and tests use Vitest.
- Templates are composable builders and file maps instead of monolithic strings.

### Removed

- The `raunak` binary and the `generate:feature` / `generate:model` commands.
- Legacy `core/`, `config/`, and `root/` scaffolding.
