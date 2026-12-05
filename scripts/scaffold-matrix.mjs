#!/usr/bin/env node
/**
 * Scaffold every supported stack without installing dependencies. This catches
 * template regressions (missing entry files, broken ORM wiring, JS output) in
 * seconds and runs in CI on every push.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "raw-matrix-"));
const cli = path.join(process.cwd(), "dist", "index.js");

function run(args, cwd = root) {
  return execFileSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, RAW_NO_PROMPTS: "1" },
  });
}

const cases = [
  {
    name: "api-express",
    args: ["--preset", "api", "--stack", "express", "--db", "postgres"],
    files: ["src/server.ts", "src/http/app.ts", "src/infrastructure/db.ts"],
  },
  {
    name: "api-fastify",
    args: ["--preset", "api", "--stack", "fastify", "--db", "postgres"],
    files: ["src/server.ts", "src/http/app.ts"],
  },
  {
    name: "api-hono",
    args: ["--preset", "api", "--stack", "hono", "--db", "postgres"],
    files: ["src/server.ts", "src/http/app.ts"],
  },
  {
    name: "api-nest",
    args: ["--preset", "api", "--stack", "nest", "--db", "postgres"],
    files: ["src/main.ts", "src/app.module.ts"],
  },
  {
    name: "api-prisma",
    args: ["--preset", "api", "--stack", "express", "--db", "postgres", "--orm", "prisma"],
    files: ["prisma/schema.prisma", "src/infrastructure/prisma.ts"],
  },
  {
    name: "api-drizzle",
    args: ["--preset", "api", "--stack", "hono", "--db", "sqlite", "--orm", "drizzle"],
    files: ["drizzle.config.ts", "src/infrastructure/schema.ts", "src/infrastructure/drizzle.ts"],
  },
  {
    name: "api-js",
    args: ["--preset", "api", "--stack", "express", "--db", "postgres", "--language", "js"],
    files: ["src/server.js", "src/http/app.js", "src/config/env.js"],
    noTs: true,
  },
  {
    name: "web-next",
    args: ["--preset", "web", "--stack", "next"],
    files: ["app/page.tsx", "app/layout.tsx"],
  },
  {
    name: "web-react",
    args: ["--preset", "web", "--stack", "react"],
    files: ["src/main.tsx", "src/App.tsx", "index.html"],
  },
  {
    name: "web-vue",
    args: ["--preset", "web", "--stack", "vue"],
    files: ["src/main.ts", "src/App.vue", "index.html"],
  },
  {
    name: "web-nuxt",
    args: ["--preset", "web", "--stack", "nuxt"],
    files: ["nuxt.config.ts", "app.vue"],
  },
  {
    name: "web-sveltekit",
    args: ["--preset", "web", "--stack", "sveltekit"],
    files: ["src/routes/+page.svelte", "svelte.config.js"],
  },
  {
    name: "web-astro",
    args: ["--preset", "web", "--stack", "astro"],
    files: ["astro.config.mjs", "src/pages/index.astro"],
  },
  {
    name: "web-angular",
    args: ["--preset", "web", "--stack", "angular"],
    files: ["src/main.ts", "angular.json"],
  },
  {
    name: "web-next-js",
    args: ["--preset", "web", "--stack", "next", "--language", "js"],
    files: ["app/page.jsx", "app/layout.jsx"],
    noTs: true,
  },
  {
    name: "monorepo",
    args: ["--preset", "monorepo", "--api", "express", "--web", "next", "--db", "postgres"],
    files: ["apps/api/src/server.ts", "apps/web/app/page.tsx", "turbo.json"],
  },
];

const failures = [];
for (const testCase of cases) {
  const directory = path.join(root, testCase.name);
  try {
    run(["create", testCase.name, ...testCase.args, "--no-install", "--no-git", "--yes"]);
    for (const relative of testCase.files) {
      if (!fs.existsSync(path.join(directory, relative))) {
        throw new Error(`missing ${relative}`);
      }
    }
    if (testCase.noTs) {
      const offenders = walk(directory).filter(
        (relative) => relative.endsWith(".ts") && !relative.endsWith(".d.ts"),
      );
      if (offenders.length > 0) {
        throw new Error(`JavaScript project contains TypeScript sources: ${offenders.join(", ")}`);
      }
    }
    const doctor = JSON.parse(run(["doctor", "--json"], directory));
    if (doctor.summary.error > 0) {
      throw new Error(`doctor reported ${doctor.summary.error} error(s)`);
    }
    console.log(`✔ ${testCase.name}`);
  } catch (error) {
    failures.push(`${testCase.name}: ${error instanceof Error ? error.message : String(error)}`);
    console.error(`✖ ${testCase.name}`);
  }
}

function walk(directory, base = directory) {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(absolute, base));
    else files.push(path.relative(base, absolute));
  }
  return files;
}

fs.rmSync(root, { recursive: true, force: true });

if (failures.length > 0) {
  console.error(`\n${failures.length} scaffold case(s) failed:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(`\nscaffold matrix: ${cases.length} cases passed`);
