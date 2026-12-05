import path from "node:path";
import fs from "fs-extra";
import type {
  BackendStack,
  Blueprint,
  Database,
  FrontendStack,
  Orm,
  Preset,
} from "../domain/blueprint.js";
import type { CapabilityId } from "../domain/capabilities.js";
import { createManifest } from "../domain/manifest.js";
import type { Plan } from "../domain/plan.js";
import { type PackageJson, readPackageJson } from "../infrastructure/package-json.js";
import { detectPackageManager } from "../infrastructure/package-manager.js";
import { planCreateProject } from "./create-project.js";

export type InitProjectInput = {
  directory: string;
  version: string;
};

export type DetectedProject = {
  blueprint: Blueprint;
  capabilities: CapabilityId[];
};

const BACKENDS: Array<[string, BackendStack]> = [
  ["@nestjs/core", "nest"],
  ["fastify", "fastify"],
  ["hono", "hono"],
  ["express", "express"],
];

const FRONTENDS: Array<[string, FrontendStack]> = [
  ["next", "next"],
  ["nuxt", "nuxt"],
  ["@angular/core", "angular"],
  ["@sveltejs/kit", "sveltekit"],
  ["astro", "astro"],
  ["vue", "vue"],
  ["react", "react"],
];

export async function planInitProject(input: InitProjectInput): Promise<Plan> {
  const pkg = await readPackageJson(input.directory);
  const name = path.basename(input.directory);

  if (!pkg) {
    return planCreateProject({
      name,
      directory: input.directory,
      blueprint: {
        preset: "api",
        apiStack: "express",
        webStack: null,
        database: "postgres",
        orm: "rawlib",
        auth: "none",
        ui: "none",
        language: "ts",
        packageManager: (await detectPackageManager(input.directory)) ?? "npm",
      },
      capabilities: ["rawlib", "tests"],
      version: input.version,
    });
  }

  const paths = await detectAppPaths(input.directory);
  const detected = await detectProject(input.directory, pkg, paths);
  const manifest = createManifest({
    name: pkg.name ?? name,
    blueprint: detected.blueprint,
    capabilities: detected.capabilities,
    packageManager: detected.blueprint.packageManager,
    version: input.version,
    paths,
  });

  const plan: Plan = {
    root: input.directory,
    files: [
      {
        path: ".raw/project.json",
        action: "create",
        content: `${JSON.stringify(manifest, null, 2)}\n`,
        reason: "Project manifest",
      },
      {
        path: ".raw/generated.json",
        action: "create",
        content: `${JSON.stringify({ schemaVersion: 2, files: {}, updatedAt: new Date().toISOString() }, null, 2)}\n`,
        reason: "Generated file hashes",
      },
    ],
    commands: [],
    warnings: [],
  };

  if (!(await fs.pathExists(path.join(input.directory, ".gitignore")))) {
    plan.files.push({
      path: ".gitignore",
      action: "create",
      content: "node_modules\ndist\n.env\n.raw/tmp\n",
    });
  }

  return plan;
}

async function detectAppPaths(directory: string): Promise<{ api?: string; web?: string }> {
  const paths: { api?: string; web?: string } = {};
  if (await fs.pathExists(path.join(directory, "apps/api/package.json"))) paths.api = "apps/api";
  if (await fs.pathExists(path.join(directory, "apps/web/package.json"))) paths.web = "apps/web";
  return paths;
}

async function detectProject(
  directory: string,
  pkg: PackageJson,
  paths: { api?: string; web?: string },
): Promise<DetectedProject> {
  const workspacePaths = [paths.api, paths.web].filter((value): value is string => Boolean(value));
  if (workspacePaths.length === 0) return detectFromPackageJson(pkg);

  const dependencies: Record<string, string> = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
  };
  for (const relative of workspacePaths) {
    const workspace = await readPackageJson(path.join(directory, relative));
    if (!workspace) continue;
    Object.assign(dependencies, workspace.dependencies, workspace.devDependencies);
  }
  return detectFromPackageJson({ ...pkg, dependencies });
}

export function detectFromPackageJson(pkg: PackageJson): DetectedProject {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const has = (name: string): boolean => Boolean(deps[name]);

  const apiStack = BACKENDS.find(([name]) => has(name))?.[1] ?? null;
  const webStack = FRONTENDS.find(([name]) => has(name))?.[1] ?? null;

  const database = detectDatabase(deps);
  const orm = detectOrm(deps, database);
  const capabilities: CapabilityId[] = [];
  if (orm === "rawlib") capabilities.push("rawlib");
  if (orm === "prisma") capabilities.push("prisma");
  if (orm === "drizzle") capabilities.push("drizzle");
  if (has("multer") || has("@fastify/multipart")) capabilities.push("uploads");
  if (has("vitest") || has("jest")) capabilities.push("tests");

  const preset: Preset = apiStack && webStack ? "fullstack" : apiStack ? "api" : "web";
  const packageManager = detectManagerFromPackageJson(pkg);

  return {
    capabilities,
    blueprint: {
      preset,
      apiStack,
      webStack,
      database,
      orm,
      auth: "none",
      ui: "none",
      language: "ts",
      packageManager,
    },
  };
}

function detectOrm(deps: Record<string, string>, database: Database): Orm {
  if (database === "none") return "none";
  if (deps["@prisma/client"] || deps.prisma) return "prisma";
  if (deps["drizzle-orm"] || deps["drizzle-kit"]) return "drizzle";
  return "rawlib";
}

function detectDatabase(deps: Record<string, string>): Database {
  if (deps.pg || deps.postgres || deps["@prisma/client"] || deps.drizzle) return "postgres";
  if (deps.mongodb || deps.mongoose) return "mongo";
  if (deps["better-sqlite3"] || deps["node:sqlite"]) return "sqlite";
  return "none";
}

function detectManagerFromPackageJson(pkg: PackageJson): Blueprint["packageManager"] {
  const declared = String((pkg as { packageManager?: string }).packageManager ?? "").split("@")[0];
  if (declared === "pnpm" || declared === "yarn" || declared === "bun" || declared === "npm") {
    return declared;
  }
  return "npm";
}
