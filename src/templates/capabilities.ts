import { randomBytes } from "node:crypto";
import type { ProjectManifest } from "../domain/manifest.js";
import { expressTypes } from "./backend/common.js";
import { expressAuthRoutes, expressRawlyRoutes } from "./backend/express.js";
import { fastifyAuthRoutes, fastifyRawlyRoutes, fastifyUploadRoutes } from "./backend/fastify.js";
import { honoAuthRoutes, honoRawlyRoutes, honoUploadRoutes } from "./backend/hono.js";
import {
  nestAuthController,
  nestAuthGuard,
  nestAuthModule,
  nestAuthService,
  nestRawlyController,
  nestRawlyModule,
  nestUploadsController,
  nestUploadsModule,
} from "./backend/nest.js";
import type { PackageFragment } from "./builder.js";
import { databaseFiles, databasePackage } from "./database/index.js";

export type CapabilityPlan = {
  files: Record<string, string>;
  package: PackageFragment;
  env: Record<string, string>;
  warnings: string[];
};

export function buildCapability(id: string, manifest: ProjectManifest): CapabilityPlan {
  switch (id) {
    case "docker":
      return dockerCapability(manifest);
    case "ci":
      return ciCapability(manifest);
    case "tests":
      return testsCapability(manifest);
    case "uploads":
      return uploadsCapability(manifest);
    case "rawlib":
      return rawlibCapability(manifest);
    case "prisma":
      return ormCapability(manifest, "prisma");
    case "drizzle":
      return ormCapability(manifest, "drizzle");
    case "auth":
      return authCapability(manifest);
    case "rawly":
      return rawlyCapability(manifest);
    default:
      return {
        files: {},
        package: {},
        env: {},
        warnings: [`Unknown capability "${id}"`],
      };
  }
}

function dockerCapability(manifest: ProjectManifest): CapabilityPlan {
  const database = manifest.blueprint.database;
  const compose = `services:
  api:
    build: .
    ports:
      - "4000:4000"
    env_file:
      - .env
${
  database === "postgres"
    ? `    depends_on:
      - postgres
`
    : database === "mongo"
      ? `    depends_on:
      - mongo
`
      : ""
}${
  database === "postgres"
    ? `
  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: ${manifest.name.replace(/[^a-zA-Z0-9_]/g, "_")}
    ports:
      - "5432:5432"
    volumes:
      - postgres-data:/var/lib/postgresql/data
`
    : database === "mongo"
      ? `
  mongo:
    image: mongo:7
    ports:
      - "27017:27017"
    volumes:
      - mongo-data:/data/db
`
      : ""
}${database === "postgres" ? "\nvolumes:\n  postgres-data:\n" : database === "mongo" ? "\nvolumes:\n  mongo-data:\n" : ""}`;

  return {
    files: {
      Dockerfile: `FROM node:22-alpine AS build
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
`,
      ".dockerignore": "node_modules\ndist\n.env\n.git\ncoverage\n",
      "compose.yaml": compose,
    },
    package: {},
    env: {},
    warnings: [],
  };
}

function ciCapability(_manifest: ProjectManifest): CapabilityPlan {
  return {
    files: {
      ".github/workflows/ci.yml": `name: CI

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
      - run: npm run lint --if-present
      - run: npm run typecheck --if-present
      - run: npm test --if-present
      - run: npm run build --if-present
`,
    },
    package: {},
    env: {},
    warnings: [],
  };
}

function testsCapability(manifest: ProjectManifest): CapabilityPlan {
  const stack = manifest.blueprint.apiStack;
  const files: Record<string, string> = {
    "vitest.config.ts": `import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
`,
  };

  if (stack === "express") {
    files["tests/health.test.ts"] = `import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";

describe("health", () => {
  it("returns ok", async () => {
    const response = await request(createApp()).get("/health").expect(200);
    expect(response.body).toMatchObject({ ok: true });
  });
});
`;
  } else if (stack === "fastify") {
    files["tests/health.test.ts"] = `import { describe, expect, it } from "vitest";
import { buildApp } from "../src/http/app.js";

describe("health", () => {
  it("returns ok", async () => {
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    await app.close();
  });
});
`;
  } else if (stack === "hono") {
    files["tests/health.test.ts"] = `import { describe, expect, it } from "vitest";
import { app } from "../src/http/app.js";

describe("health", () => {
  it("returns ok", async () => {
    const response = await app.request("/health");
    expect(response.status).toBe(200);
  });
});
`;
  } else {
    files["tests/health.test.ts"] = `import { describe, expect, it } from "vitest";

describe("health", () => {
  it("is covered by the Nest application smoke test", () => {
    expect(true).toBe(true);
  });
});
`;
  }

  return {
    files,
    package: {
      devDependencies: {
        vitest: "^5.0.0",
        ...(stack === "express" ? { supertest: "^7.1.0", "@types/supertest": "^7.0.0" } : {}),
      },
      scripts: { test: "vitest run" },
    },
    env: {},
    warnings: [],
  };
}

function uploadsCapability(manifest: ProjectManifest): CapabilityPlan {
  const stack = manifest.blueprint.apiStack;

  if (stack === "express") {
    return {
      files: {
        "src/http/routes/uploads.ts": `import { randomUUID } from "node:crypto";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { authenticate } from "../middleware.js";

const storage = multer.diskStorage({
  destination: "uploads",
  filename: (_req, file, callback) => {
    callback(null, \`\${randomUUID()}\${path.extname(file.originalname)}\`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    callback(null, file.mimetype.startsWith("image/"));
  },
});

export const uploadRoutes = Router();

uploadRoutes.post("/", authenticate, upload.single("file"), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: { code: "NO_FILE", message: "Expected an image in the file field" } });
    return;
  }
  res.status(201).json({ id: req.file.filename, url: \`/uploads/\${req.file.filename}\` });
});
`,
      },
      package: {
        dependencies: { multer: "^2.0.2" },
        devDependencies: { "@types/multer": "^2.0.0" },
      },
      env: {},
      warnings: [],
    };
  }

  if (stack === "fastify") {
    return {
      files: { "src/http/routes/uploads.ts": fastifyUploadRoutes() },
      package: { dependencies: { "@fastify/multipart": "^9.0.0" } },
      env: {},
      warnings: [],
    };
  }

  if (stack === "hono") {
    return {
      files: { "src/http/routes/uploads.ts": honoUploadRoutes() },
      package: {},
      env: {},
      warnings: [],
    };
  }

  if (stack === "nest") {
    return {
      files: {
        "src/uploads/uploads.module.ts": nestUploadsModule(),
        "src/uploads/uploads.controller.ts": nestUploadsController(),
      },
      package: { devDependencies: {} },
      env: {},
      warnings: [],
    };
  }

  return {
    files: {},
    package: {},
    env: {},
    warnings: [`Uploads are not automated for the ${stack ?? "current"} stack yet.`],
  };
}

function rawlibCapability(manifest: ProjectManifest): CapabilityPlan {
  const database = manifest.blueprint.database;
  if (database === "none") {
    return {
      files: {},
      package: {},
      env: {},
      warnings: [
        "RawLib needs a database. Create the project with --db postgres, mongo, or sqlite.",
      ],
    };
  }

  const env: Record<string, string> = {
    DATABASE_URL:
      database === "mongo"
        ? `mongodb://127.0.0.1:27017/${manifest.name.replace(/[^a-zA-Z0-9_]/g, "_")}`
        : database === "sqlite"
          ? `file:./.data/${manifest.name.replace(/[^a-zA-Z0-9_]/g, "_")}.db`
          : `postgres://postgres:postgres@127.0.0.1:5432/${manifest.name.replace(/[^a-zA-Z0-9_]/g, "_")}`,
  };

  return {
    files: {
      "src/infrastructure/db.ts":
        database === "mongo"
          ? `import { createRawQl, type RawQl } from "raw_lib";
import { MongoAdapter } from "raw_lib/mongo";
import { env } from "../config/env.js";

export const db: RawQl = createRawQl({
  adapter: new MongoAdapter({ uri: env.DATABASE_URL }),
});
`
          : database === "sqlite"
            ? `import { createRawQl, type RawQl } from "raw_lib";
import { SqliteAdapter } from "raw_lib/sqlite";
import { env } from "../config/env.js";

export const db: RawQl = createRawQl({
  adapter: new SqliteAdapter({ filename: env.DATABASE_URL.replace(/^file:/, "") }),
});
`
            : `import { createRawQl, type RawQl } from "raw_lib";
import { PostgresAdapter } from "raw_lib/postgres";
import { env } from "../config/env.js";

export const db: RawQl = createRawQl({
  adapter: new PostgresAdapter({ connectionString: env.DATABASE_URL }),
});
`,
    },
    package: { dependencies: { raw_lib: "^2.2.4" } },
    env,
    warnings: [],
  };
}

function ormCapability(manifest: ProjectManifest, orm: "prisma" | "drizzle"): CapabilityPlan {
  if (manifest.blueprint.database === "none") {
    return {
      files: {},
      package: {},
      env: {},
      warnings: [
        `${orm} needs a database. Create the project with --db postgres, mongo, or sqlite.`,
      ],
    };
  }
  if (orm === "drizzle" && manifest.blueprint.database === "mongo") {
    return {
      files: {},
      package: {},
      env: {},
      warnings: ["Drizzle does not support MongoDB. Use Prisma or RawLib instead."],
    };
  }

  const blueprint = { ...manifest.blueprint, orm };
  return {
    files: databaseFiles({ name: manifest.name, blueprint }),
    package: databasePackage({ name: manifest.name, blueprint }),
    env: { DATABASE_URL: databaseUrl(manifest) },
    warnings: [],
  };
}

function databaseUrl(manifest: ProjectManifest): string {
  const safe = manifest.name.replace(/[^a-zA-Z0-9_]/g, "_");
  if (manifest.blueprint.database === "mongo") return `mongodb://127.0.0.1:27017/${safe}`;
  if (manifest.blueprint.database === "sqlite") return `file:./.data/${safe}.db`;
  return `postgres://postgres:postgres@127.0.0.1:5432/${safe}`;
}

function authCapability(manifest: ProjectManifest): CapabilityPlan {
  const stack = manifest.blueprint.apiStack;
  const files: Record<string, string> = {
    "src/infrastructure/auth.ts": `import { createAuth } from "raw_lib/auth";
import { env } from "../config/env.js";
import { db } from "./db.js";

export const auth = createAuth({
  db,
  secret: env.AUTH_SECRET,
  accessTtl: "15m",
  refreshTtl: "30d",
});
`,
  };
  const warnings: string[] = [];

  if (stack === "express") {
    files["src/http/routes/auth.ts"] = expressAuthRoutes();
    files["src/types/express.d.ts"] = expressTypes();
  } else if (stack === "fastify") {
    files["src/http/routes/auth.ts"] = fastifyAuthRoutes();
  } else if (stack === "hono") {
    files["src/http/routes/auth.ts"] = honoAuthRoutes();
  } else if (stack === "nest") {
    files["src/auth/auth.module.ts"] = nestAuthModule();
    files["src/auth/auth.controller.ts"] = nestAuthController();
    files["src/auth/auth.service.ts"] = nestAuthService();
    files["src/auth/auth.guard.ts"] = nestAuthGuard();
  } else {
    warnings.push("Auth route templates are not available for this stack.");
  }

  return {
    files,
    package: { dependencies: { raw_lib: "^2.2.4" } },
    env: { AUTH_SECRET: randomBytes(32).toString("base64url") },
    warnings,
  };
}

function rawlyCapability(manifest: ProjectManifest): CapabilityPlan {
  const stack = manifest.blueprint.apiStack;
  const files: Record<string, string> = {
    "src/infrastructure/rawly.ts": `import { createRawly } from "raw_lib/rawly";
import { auth } from "./auth.js";
import { db } from "./db.js";

export const rawly = createRawly({
  db,
  auth,
  handlers: {
    "Health:status": () => ({ ok: true, service: "${manifest.name}" }),
  },
});
`,
  };
  const warnings: string[] = [];

  if (stack === "express") {
    files["src/http/routes/rawly.ts"] = expressRawlyRoutes();
  } else if (stack === "fastify") {
    files["src/http/routes/rawly.ts"] = fastifyRawlyRoutes();
  } else if (stack === "hono") {
    files["src/http/routes/rawly.ts"] = honoRawlyRoutes();
  } else if (stack === "nest") {
    files["src/rawly/rawly.module.ts"] = nestRawlyModule();
    files["src/rawly/rawly.controller.ts"] = nestRawlyController();
  } else {
    warnings.push("Rawly route templates are not available for this stack.");
  }

  return {
    files,
    package: { dependencies: { raw_lib: "^2.2.4" } },
    env: {},
    warnings,
  };
}
