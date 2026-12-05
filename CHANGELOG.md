# Changelog

All notable changes to `raw_cli` are documented here.

## 2.1.0

### Added

- Optional Prisma and Drizzle scaffolding via `--orm prisma` / `--orm drizzle`.
  Prisma generates `prisma/schema.prisma`, a client, and database scripts;
  Drizzle generates a typed schema, config, and client for PostgreSQL or SQLite.
- `raw generate resource` appends Prisma models and Drizzle tables to the schema
  and emits ORM-specific repositories for every backend stack.
- JavaScript output via `--language js`. Templates are compiled with the
  TypeScript compiler so JS projects use `.js` / `.jsx` files, node scripts, and
  no `tsc` build step. NestJS and Angular remain TypeScript-only.
- `raw add prisma`, `raw add drizzle`, and `raw add rawlib` switch the manifest
  ORM so subsequently generated resources use the selected data layer.
- Optional OpenAI-compatible provider for `raw ai` via `RAW_AI_API_KEY` /
  `OPENAI_API_KEY`, with `RAW_AI_BASE_URL` and `RAW_AI_MODEL` overrides.
- `scaffold-matrix` script and CI step that scaffolds all 16 backend, frontend,
  monorepo, ORM, and JavaScript combinations without installing dependencies.

### Changed

- `raw remove` now reverses capability wiring end to end: it deletes capability
  files, unmounts routes and NestJS modules, removes auth middleware and env
  keys, prunes dependencies, and removes dependent capabilities with a warning.
  Removed files are also dropped from `.raw/generated.json`.
- `raw upgrade` re-renders generated files from the current templates and reports
  them with `--check`, instead of only bumping `templateVersion`. It restores
  missing generated files and adds new template files, but never overwrites
  user-owned files such as `package.json`, `.env`, schemas, or patched wiring.
- `raw add` and `raw remove` accept both space-separated and comma-separated
  capability names.
- Generated projects include a `biome.json` that matches the template style, so
  `raw verify` passes lint on fresh projects. Biome formatting of `.raw` metadata
  is ignored.
- Prisma and Drizzle resources support `date`/`json` fields with input mapping.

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
