# raw

`raw` is the project compiler for the Raw ecosystem. It scaffolds TypeScript and
JavaScript projects, keeps generated code in sync through a manifest, and adds
data, auth, AI, and lifecycle features without taking ownership away from you.

```bash
npx raw_cli create my-api --preset api --stack express --db postgres
```

> Package name: `raw_cli` · Binary: `raw` · Requires Node.js >= 22.

You can also install it globally:

```bash
npm install -g raw_cli
raw create my-api --preset api --stack express --db postgres
```

## Why raw

- **Plan first.** Every command builds a reviewable plan. `--dry-run` prints the
  plan and diffs without writing, `--json` prints machine-readable output, and
  files are only overwritten with `--force`.
- **Clean architecture by default.** Backend resources are split into domain,
  application, infrastructure, and HTTP layers instead of one large file.
- **RawLib is first class.** Postgres, MongoDB, and SQLite adapters, auth, and
  Rawly intents are wired in when you want them. Prisma and Drizzle are optional,
  not required.
- **Lifecycle, not one-shot scaffolding.** A manifest at `.raw/project.json` and
  content hashes at `.raw/generated.json` power `doctor`, `diff`, `inspect`,
  `verify`, and `upgrade`.
- **AI-ready.** Generate agent rules, build compact LLM context, and expose the
  same plan/apply engine through an MCP server.

## Requirements

- Node.js 22 or newer
- npm, pnpm, yarn, or bun

## Quick start

```bash
# Scaffold into a new directory
npx raw_cli create my-api --preset api --stack express --db postgres --auth rawlib

# Scaffold into the current directory
mkdir my-api && cd my-api
npx raw_cli create ./ --preset api --stack express --db postgres --auth rawlib

# A single frontend app
npx raw_cli create my-web --preset web --stack next

# A fullstack monorepo with npm workspaces and Turborepo
npx raw_cli create platform --preset monorepo --api fastify --web next --db postgres

cd my-api
cp .env.example .env
npm run dev
npx raw_cli doctor
```

`raw create ./` (or `raw create .`) scaffolds directly into the current working
directory. The project name is derived from the directory name, and existing
files are never overwritten unless you pass `--force`.

## Presets and stacks

| Preset      | What it creates                                                              |
| ----------- | ---------------------------------------------------------------------------- |
| `api`       | One backend service                                                          |
| `web`       | One frontend app                                                             |
| `fullstack` | Backend and frontend in one project                                          |
| `monorepo`  | npm workspaces + Turborepo with `apps/api`, `apps/web`, `packages/contracts` |
| `saas`      | Fullstack SaaS-oriented preset with auth and UI defaults                     |

**Backend stacks:** Express, Fastify, Hono, NestJS

**Frontend stacks:** Next.js, React (Vite), Vue (Vite), Nuxt, Angular, SvelteKit, Astro

**Databases:** PostgreSQL, MongoDB, SQLite, none

**ORMs:** RawLib (default), Prisma, Drizzle

**Languages:** TypeScript, JavaScript

**Package managers:** npm, pnpm, yarn, bun

Run `raw list` for the live list of presets, stacks, and capabilities.

## Commands

### Create and initialize

```bash
raw create [name] [options]   # name may be ./ to scaffold in place
raw init
```

`create` options:

| Option                  | Description                                       |
| ----------------------- | ------------------------------------------------- |
| `--preset <preset>`     | `api`, `web`, `fullstack`, `monorepo`, `saas`     |
| `--stack <stack>`       | Backend or frontend stack                         |
| `--api <stack>`         | Backend stack for fullstack and monorepo presets  |
| `--web <stack>`         | Frontend stack for fullstack and monorepo presets |
| `--db <database>`       | `postgres`, `mongo`, `sqlite`, `none`             |
| `--orm <orm>`           | `rawlib`, `prisma`, `drizzle`, `none`             |
| `--language <language>` | `ts` (default) or `js`                            |
| `--auth <provider>`     | `rawlib` or `none`                                |
| `--ui <kit>`            | `tailwind`, `shadcn`, `none`                      |
| `--pm <manager>`        | `npm`, `pnpm`, `yarn`, `bun`                      |
| `--capabilities <list>` | Comma-separated capabilities                      |
| `--no-git`              | Skip git initialization                           |
| `--no-install`          | Skip dependency installation                      |
| `--offline`             | Use the package manager's offline mode            |

`raw init` adds Raw metadata to an existing project and detects its stack from
`package.json`.

### Extend the project

```bash
raw add auth rawly docker
raw remove docker
raw generate resource post --fields "title:string, body:text, published:boolean:optional" --ui --tests
raw g resource comment --fields "body:text"
```

Capabilities: `rawlib`, `prisma`, `drizzle`, `auth`, `rawly`, `uploads`, `docker`,
`ci`, `tests`. Dependencies are resolved automatically, so `raw add auth` also
installs `rawlib` and `rawly`. Adding `prisma` or `drizzle` also switches the
manifest ORM so generated resources use it.

`raw remove` reverses capability wiring: routes and NestJS modules are
unmounted, environment keys and dependencies are removed, the capability files
are deleted, and dependent capabilities are removed with a warning. Use
`--dry-run` to review the plan first.

Data layer choices:

- **RawLib** is the default. No schema generation is required.
- **Prisma** scaffolds `prisma/schema.prisma`, a client, and database scripts.
  `raw generate resource` appends the model to the schema.
- **Drizzle** scaffolds `drizzle.config.ts`, a typed schema, and a client.
  `raw generate resource` appends the table to the schema.

```bash
raw create shop --db postgres --orm prisma
raw create notes --db sqlite --orm drizzle --language js
```

JavaScript projects use the same templates rendered without type syntax. NestJS
and Angular require TypeScript and are rejected with a clear error for
`--language js`.

Field syntax:

```text
name:type[:modifier]
```

Types: `string`, `text`, `number`, `boolean`, `date`, `json`, `uuid`, `enum=a|b`.

Modifiers: `optional`, `unique`, `required`.

### Lifecycle

```bash
raw doctor            # manifest, files, node version, drift, configuration
raw doctor --fix      # apply safe fixes
raw diff              # files edited or missing since generation
raw inspect           # blueprint, capabilities, layers, and routes
raw verify            # lint, typecheck, test, build
raw upgrade           # re-render generated files from the current templates
raw upgrade --check   # report files that differ without writing them
raw migrate           # migrate a v1 raunak project
raw list              # presets, stacks, capabilities
raw info              # environment and detected project details
```

### AI and agents

```bash
raw ai "add auth and docker"
raw ai "create a post resource"
raw ai "explain this project"
raw g rules --target agents,claude,cursor,copilot
raw context --budget 8000 --format md
raw mcp
```

- `raw ai` turns common requests into a plan. When `RAW_AI_API_KEY` (or
  `OPENAI_API_KEY`) is set, free-form requests are sent to an OpenAI-compatible
  endpoint; set `RAW_AI_BASE_URL` and `RAW_AI_MODEL` to use another provider.
  Without a key, it stays deterministic and reports that a provider is required.
- `raw g rules` writes `AGENTS.md`, `CLAUDE.md`, Cursor rules, and Copilot
  instructions from the project manifest.
- `raw context` builds a compact Markdown or JSON context for an LLM.
- `raw mcp` starts a stdio MCP server exposing plan/apply, doctor, inspect, and
  listing tools to MCP clients.

## Generated layout

A backend resource follows this shape:

```text
src/
  domain/
    entities/post.ts
    repositories/post-repository.ts
  application/
    dto/post.ts
    use-cases/posts/create-post.ts
    use-cases/posts/list-posts.ts
    use-cases/posts/get-post.ts
    use-cases/posts/update-post.ts
    use-cases/posts/delete-post.ts
  infrastructure/
    repositories/raw-post-repository.ts
  http/
    routes/posts.ts
tests/posts.route.test.ts
```

The manifest at `.raw/project.json` records the blueprint, capabilities,
resources, package manager, and app paths. `.raw/generated.json` stores content
hashes so `raw diff` and `raw doctor` can tell generated files from local edits.

## Plan, apply, and safety

- Generated files are written atomically.
- Existing files with different content are reported as conflicts, not silently
  overwritten. Pass `--force` to replace them.
- `--dry-run` never writes; `--json` always reports the plan and result.
- `raw doctor` flags drift and missing files; `raw diff` shows exactly what
  changed.
- Removing a capability also removes capabilities that depend on it and deletes
  only the files that capability generated.

## Development

```bash
npm install
npm run dev        # run the CLI from source
npm run typecheck
npm run lint
npm test
npm run build
npm run smoke      # build and scaffold a sample project end to end
```

The codebase is split into `domain`, `application`, `infrastructure`,
`presentation`, and `templates`. Templates are composable builders and file maps,
not one large string.

## License

MIT © Raunak Pandey
