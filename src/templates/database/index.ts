import type { Blueprint } from "../../domain/blueprint.js";
import type { PackageFragment } from "../builder.js";

export type DatabaseTemplateInput = {
  name: string;
  blueprint: Blueprint;
};

export function databaseFiles(input: DatabaseTemplateInput): Record<string, string> {
  if (input.blueprint.orm === "prisma") return prismaFiles(input);
  if (input.blueprint.orm === "drizzle") return drizzleFiles(input);
  return {};
}

export function databasePackage(input: DatabaseTemplateInput): PackageFragment {
  if (input.blueprint.orm === "prisma") {
    return {
      dependencies: { "@prisma/client": "^6.0.0" },
      devDependencies: { prisma: "^6.0.0" },
      scripts: {
        "db:generate": "prisma generate",
        "db:push": "prisma db push",
        "db:studio": "prisma studio",
        postinstall: "prisma generate",
        ...(input.blueprint.database === "mongo" ? {} : { "db:migrate": "prisma migrate dev" }),
      },
    };
  }

  if (input.blueprint.orm === "drizzle") {
    const postgres = input.blueprint.database === "postgres";
    return {
      dependencies: {
        "drizzle-orm": "^0.44.0",
        ...(postgres ? { pg: "^8.16.0" } : { "better-sqlite3": "^12.0.0" }),
      },
      devDependencies: {
        "drizzle-kit": "^0.31.0",
        ...(postgres ? { "@types/pg": "^8.15.0" } : { "@types/better-sqlite3": "^7.6.13" }),
      },
      scripts: {
        "db:generate": "drizzle-kit generate",
        "db:push": "drizzle-kit push",
        "db:studio": "drizzle-kit studio",
      },
    };
  }

  return {};
}

function prismaFiles(input: DatabaseTemplateInput): Record<string, string> {
  const provider =
    input.blueprint.database === "mongo"
      ? "mongodb"
      : input.blueprint.database === "sqlite"
        ? "sqlite"
        : "postgresql";

  return {
    "prisma/schema.prisma": `generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "${provider}"
  url      = env("DATABASE_URL")
}

// raw:models
`,
    "src/infrastructure/prisma.ts": `import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();
`,
  };
}

function drizzleFiles(input: DatabaseTemplateInput): Record<string, string> {
  const postgres = input.blueprint.database === "postgres";

  return {
    "drizzle.config.ts": `import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/infrastructure/schema.ts",
  out: "./drizzle",
  dialect: "${postgres ? "postgresql" : "sqlite"}",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "${postgres ? "postgres://postgres:postgres@127.0.0.1:5432/app" : "file:./.data/app.db"}",
  },
});
`,
    "src/infrastructure/schema.ts": postgres
      ? `import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// raw:tables
`
      : `import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// raw:tables
`,
    "src/infrastructure/drizzle.ts": postgres
      ? `import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../config/env.js";
import * as schema from "./schema.js";

const pool = new Pool({ connectionString: env.DATABASE_URL });

export const db = drizzle(pool, { schema });
`
      : `import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { env } from "../config/env.js";
import * as schema from "./schema.js";

const sqlite = new Database(env.DATABASE_URL.replace(/^file:/, ""));

export const db = drizzle(sqlite, { schema });
`,
  };
}
