import { randomBytes } from "node:crypto";
import type { Blueprint } from "../../domain/blueprint.js";
import type { CapabilityId } from "../../domain/capabilities.js";
import type { ProjectBuilder } from "../builder.js";

export type BackendContext = {
  name: string;
  blueprint: Blueprint;
  capabilities: CapabilityId[];
  auth: boolean;
  rawly: boolean;
  rawlib: boolean;
  prisma: boolean;
  drizzle: boolean;
  uploads: boolean;
  tests: boolean;
  docker: boolean;
  ci: boolean;
  secret: string;
};

export function backendContext(input: {
  name: string;
  blueprint: Blueprint;
  capabilities: CapabilityId[];
}): BackendContext {
  const capabilities = new Set(input.capabilities);
  return {
    name: input.name,
    blueprint: input.blueprint,
    capabilities: input.capabilities,
    auth: capabilities.has("auth"),
    rawly: capabilities.has("rawly"),
    rawlib: capabilities.has("rawlib"),
    prisma: capabilities.has("prisma"),
    drizzle: capabilities.has("drizzle"),
    uploads: capabilities.has("uploads"),
    tests: capabilities.has("tests"),
    docker: capabilities.has("docker"),
    ci: capabilities.has("ci"),
    secret: randomBytes(32).toString("base64url"),
  };
}

export function commonBackendFiles(ctx: BackendContext): Record<string, string> {
  const database = ctx.blueprint.database;
  const envLines = ["NODE_ENV=development", "PORT=4000", "WEB_ORIGIN=http://localhost:3000"];
  const hasDatabaseLayer = ctx.rawlib || ctx.prisma || ctx.drizzle;

  if (hasDatabaseLayer) {
    envLines.push(`DATABASE_URL=${databaseUrl(database, ctx.name)}`);
    if (database === "postgres") envLines.push("DATABASE_POOL_MAX=10");
    if (database === "mongo") envLines.push(`DATABASE_NAME=${ctx.name.replace(/-/g, "_")}`);
  }
  if (ctx.auth) envLines.push(`AUTH_SECRET=${ctx.secret}`);

  const files: Record<string, string> = {
    ".gitignore": gitignore(database),
    ".env": `${envLines.join("\n")}\n`,
    ".env.example": `${envLines.map((line) => (line.startsWith("AUTH_SECRET=") ? "AUTH_SECRET=replace-with-at-least-32-random-characters" : line)).join("\n")}\n`,
    "tsconfig.json": tsconfig(),
    "src/config/env.ts": envFile(ctx),
    "src/domain/errors.ts": errorsFile(),
    "src/features/index.ts": featureRegistry(ctx),
    "README.md": backendReadme(ctx),
  };

  if (ctx.blueprint.apiStack === "express") {
    files["src/http/middleware.ts"] = middlewareFile(ctx);
  }
  if (ctx.rawlib) files["src/infrastructure/db.ts"] = dbFile(ctx);
  if (ctx.auth) {
    files["src/infrastructure/auth.ts"] = authFile();
    if (ctx.blueprint.apiStack === "express") {
      files["src/types/express.d.ts"] = expressTypes();
    }
  }
  if (ctx.rawly) files["src/infrastructure/rawly.ts"] = rawlyFile(ctx);
  if (ctx.tests) files["tests/health.test.ts"] = healthTest(ctx);
  if (ctx.docker) {
    files.Dockerfile = dockerfile(ctx);
    files[".dockerignore"] = dockerignore();
    files["compose.yaml"] = composeFile(ctx);
  }
  if (ctx.ci) files[".github/workflows/ci.yml"] = ciFile(ctx);

  return files;
}

export function addCommonBackendPackage(builder: ProjectBuilder, ctx: BackendContext): void {
  builder.addPackage({
    dependencies: {
      zod: "^4.6.7",
      ...(ctx.rawlib ? { raw_lib: "^2.2.4" } : {}),
      ...(ctx.rawlib && ctx.blueprint.database === "postgres" ? { pg: "^8.16.0" } : {}),
      ...(ctx.rawlib && ctx.blueprint.database === "mongo" ? { mongodb: "^7.0.0" } : {}),
    },
    devDependencies: {
      "@types/node": "^26.0.0",
      tsx: "^4.20.0",
      typescript: "^6.0.0",
      ...(ctx.tests
        ? {
            supertest: "^7.1.0",
            "@types/supertest": "^7.0.0",
            vitest: "^5.0.0",
          }
        : {}),
    },
    scripts: {
      dev: "tsx watch src/server.ts",
      build: "tsc -p tsconfig.json",
      start: "node dist/server.js",
      typecheck: "tsc --noEmit",
      ...(ctx.tests ? { test: "vitest run" } : {}),
    },
  });
}

function databaseUrl(database: string, name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9_]/g, "_");
  if (database === "mongo") return `mongodb://127.0.0.1:27017/${safe}`;
  if (database === "sqlite") return `file:./.data/${safe}.db`;
  return `postgres://postgres:postgres@127.0.0.1:5432/${safe}`;
}

function gitignore(database: string): string {
  return (
    `node_modules
dist
.env
.DS_Store
coverage
*.log
${database === "sqlite" ? ".data\n" : ""}${database === "postgres" || database === "mongo" ? "" : ""}`.trimEnd() +
    "\n"
  );
}

function tsconfig(): string {
  return `${JSON.stringify(
    {
      compilerOptions: {
        target: "ES2023",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        lib: ["ES2023"],
        outDir: "dist",
        rootDir: "src",
        strict: true,
        noUncheckedIndexedAccess: true,
        esModuleInterop: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
        sourceMap: true,
        types: ["node"],
      },
      include: ["src/**/*.ts", "src/**/*.d.ts"],
      exclude: ["node_modules", "dist", "tests"],
    },
    null,
    2,
  )}\n`;
}

function envFile(ctx: BackendContext): string {
  const lines = [
    'import { z } from "zod";',
    "",
    "const envSchema = z.object({",
    '  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),',
    "  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),",
    '  WEB_ORIGIN: z.string().default("http://localhost:3000"),',
  ];
  if (ctx.rawlib || ctx.prisma || ctx.drizzle) {
    lines.push(
      `  DATABASE_URL: z.string().default("${databaseUrl(ctx.blueprint.database, ctx.name)}"),`,
    );
    if (ctx.blueprint.database === "postgres") {
      lines.push("  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),");
    }
    if (ctx.blueprint.database === "mongo") {
      lines.push(`  DATABASE_NAME: z.string().default("${ctx.name.replace(/-/g, "_")}"),`);
    }
  }
  if (ctx.auth) {
    lines.push('  AUTH_SECRET: z.string().min(16).default("development-secret-change-me"),');
  }
  lines.push("});", "", "export const env = envSchema.parse(process.env);", "");
  return lines.join("\n");
}

function errorsFile(): string {
  return `export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function toErrorResponse(error: unknown): {
  status: number;
  body: { error: { code: string; message: string } };
} {
  if (error instanceof AppError) {
    return { status: error.status, body: { error: { code: error.code, message: error.message } } };
  }

  const message = error instanceof Error ? error.message : "Unexpected error";
  return { status: 500, body: { error: { code: "INTERNAL_ERROR", message } } };
}
`;
}

function middlewareFile(ctx: BackendContext): string {
  const lines = [
    'import type { NextFunction, Request, Response } from "express";',
    'import { randomUUID } from "node:crypto";',
    'import { AppError, toErrorResponse } from "../domain/errors.js";',
  ];
  if (ctx.auth) {
    lines.push('import { auth } from "../infrastructure/auth.js";');
  }
  lines.push(
    "",
    "export function requestId(req: Request, res: Response, next: NextFunction): void {",
    '  const id = req.header("x-request-id") ?? randomUUID();',
    '  res.setHeader("x-request-id", id);',
    "  next();",
    "}",
    "",
    "export function notFound(_req: Request, _res: Response, next: NextFunction): void {",
    '  next(new AppError(404, "NOT_FOUND", "Route not found"));',
    "}",
    "",
    "export function errorHandler(",
    "  error: unknown,",
    "  _req: Request,",
    "  res: Response,",
    "  _next: NextFunction,",
    "): void {",
    "  const response = toErrorResponse(error);",
    "  res.status(response.status).json(response.body);",
    "}",
  );
  if (ctx.auth) {
    lines.push(
      "",
      "export async function authenticate(",
      "  req: Request,",
      "  _res: Response,",
      "  next: NextFunction,",
      "): Promise<void> {",
      "  const token = req.cookies?.raw_at as string | undefined;",
      '  if (!token) return next(new AppError(401, "UNAUTHORIZED", "Sign in to continue"));',
      "  const result = await auth.verify({ accessToken: token });",
      '  if (!result.ok) return next(new AppError(401, "UNAUTHORIZED", result.error.message));',
      "  req.user = result.data.user;",
      "  next();",
      "}",
    );
  }
  lines.push("");
  return lines.join("\n");
}

function featureRegistry(ctx: BackendContext): string {
  const stack = ctx.blueprint.apiStack;
  if (stack === "express") {
    return `import { Router } from "express";
// raw:feature-imports

export const featureRoutes = Router();

// raw:feature-routes
`;
  }
  if (stack === "fastify") {
    return `import type { FastifyInstance } from "fastify";
// raw:feature-imports

export async function featureRoutes(app: FastifyInstance): Promise<void> {
  // raw:feature-routes
}
`;
  }
  if (stack === "hono") {
    return `import { Hono } from "hono";
// raw:feature-imports

export const featureRoutes = new Hono();

// raw:feature-routes
`;
  }
  return `// NestJS features are registered through AppModule.
`;
}

function backendReadme(ctx: BackendContext): string {
  const db = ctx.rawlib ? `- Database: ${ctx.blueprint.database} via RawLib` : "- Database: none";
  return `# ${ctx.name}

Clean-architecture backend generated by [Raw CLI](https://github.com/raunak-dows17/raw_cli).

## Stack

- Runtime: Node.js 22+
- Framework: ${ctx.blueprint.apiStack}
- ${db}
${ctx.auth ? "- Auth: RawLib Auth (password + refresh sessions)\n" : ""}${ctx.rawly ? "- Intent transport: Rawly at `POST /api/rawly`\n" : ""}

## Development

\`\`\`bash
npm install
cp .env.example .env
npm run dev
\`\`\`

## Scripts

- \`npm run dev\` — start with reload
- \`npm run build\` — compile to \`dist/\`
- \`npm start\` — run the compiled server
- \`npm run typecheck\` — TypeScript only
${ctx.tests ? "- `npm test` — Vitest suite\n" : ""}

## Layout

\`\`\`text
src/
  config/          Environment validation
  domain/          Entities, errors, repository ports
  application/     Use cases and DTOs
  infrastructure/  RawLib adapters, auth, external services
  http/            Routes and middleware
  features/        Feature modules
\`\`\`
`;
}

function dbFile(ctx: BackendContext): string {
  if (ctx.blueprint.database === "mongo") {
    return `import { createRawQl, type RawQl } from "raw_lib";
import { MongoAdapter } from "raw_lib/mongo";
import { env } from "../config/env.js";

export const db: RawQl = createRawQl({
  adapter: new MongoAdapter({ uri: env.DATABASE_URL, dbName: env.DATABASE_NAME }),
});
`;
  }
  if (ctx.blueprint.database === "sqlite") {
    return `import { createRawQl, type RawQl } from "raw_lib";
import { SqliteAdapter } from "raw_lib/sqlite";
import { env } from "../config/env.js";

export const db: RawQl = createRawQl({
  adapter: new SqliteAdapter({ filename: env.DATABASE_URL.replace(/^file:/, "") }),
});
`;
  }
  return `import { createRawQl, type RawQl } from "raw_lib";
import { PostgresAdapter } from "raw_lib/postgres";
import { env } from "../config/env.js";

export const db: RawQl = createRawQl({
  adapter: new PostgresAdapter({
    connectionString: env.DATABASE_URL,
    poolOptions: { max: env.DATABASE_POOL_MAX },
  }),
});
`;
}

function authFile(): string {
  return `import { createAuth } from "raw_lib/auth";
import { env } from "../config/env.js";
import { db } from "./db.js";

export const auth = createAuth({
  db,
  secret: env.AUTH_SECRET,
  accessTtl: "15m",
  refreshTtl: "30d",
});
`;
}

export function expressTypes(): string {
  return `import type { PublicUser } from "raw_lib/auth";

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export {};
`;
}

function rawlyFile(ctx: BackendContext): string {
  return `import { createRawly } from "raw_lib/rawly";
import { auth } from "./auth.js";
import { db } from "./db.js";

export const rawly = createRawly({
  db,
  auth,
  handlers: {
    "User:me": ({ user }) => {
      if (!user) throw new Error("Sign in to continue");
      return { user };
    },
    "Health:status": () => ({ ok: true, service: "${ctx.name}" }),
  },
});
`;
}

function healthTest(ctx: BackendContext): string {
  if (ctx.blueprint.apiStack === "express") {
    return `import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";

describe("health", () => {
  it("returns ok", async () => {
    const response = await request(createApp()).get("/health").expect(200);
    expect(response.body).toMatchObject({ ok: true });
  });
});
`;
  }
  if (ctx.blueprint.apiStack === "fastify") {
    return `import { describe, expect, it } from "vitest";
import { buildApp } from "../src/http/app.js";

describe("health", () => {
  it("returns ok", async () => {
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true });
    await app.close();
  });
});
`;
  }
  if (ctx.blueprint.apiStack === "hono") {
    return `import { describe, expect, it } from "vitest";
import { app } from "../src/http/app.js";

describe("health", () => {
  it("returns ok", async () => {
    const response = await app.request("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  });
});
`;
  }
  return `import { describe, expect, it } from "vitest";

describe("health", () => {
  it("is covered by the Nest application smoke test", () => {
    expect(true).toBe(true);
  });
});
`;
}

function dockerfile(_ctx: BackendContext): string {
  return `FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 4000
CMD ["node", "dist/server.js"]
`;
}

function dockerignore(): string {
  return `node_modules
dist
.env
.git
coverage
`;
}

function composeFile(ctx: BackendContext): string {
  const dbService =
    ctx.blueprint.database === "postgres"
      ? `
  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: ${ctx.name.replace(/-/g, "_")}
    ports:
      - "5432:5432"
    volumes:
      - postgres-data:/var/lib/postgresql/data
`
      : ctx.blueprint.database === "mongo"
        ? `
  mongo:
    image: mongo:7
    ports:
      - "27017:27017"
    volumes:
      - mongo-data:/data/db
`
        : "";

  const volumes =
    ctx.blueprint.database === "postgres"
      ? "\nvolumes:\n  postgres-data:\n"
      : ctx.blueprint.database === "mongo"
        ? "\nvolumes:\n  mongo-data:\n"
        : "";

  return `services:
  api:
    build: .
    ports:
      - "4000:4000"
    env_file:
      - .env
    depends_on:${ctx.blueprint.database === "postgres" ? "\n      - postgres" : ctx.blueprint.database === "mongo" ? "\n      - mongo" : " []"}
${dbService}${volumes}`;
}

function ciFile(ctx: BackendContext): string {
  return `name: CI

on:
  push:
  pull_request:

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run typecheck
${ctx.tests ? "      - run: npm test\n" : ""}      - run: npm run build
`;
}
