import path from "node:path";
import fs from "fs-extra";
import { createManifest } from "../domain/manifest.js";
import type { Plan } from "../domain/plan.js";
import { readPackageJson } from "../infrastructure/package-json.js";
import { detectFromPackageJson } from "./init-project.js";

export type MigrateInput = {
  directory: string;
  version: string;
};

export type MigrateResult = {
  plan: Plan;
  report: string[];
};

const CODEMODS: Array<{ pattern: RegExp; replacement: string; note?: string }> = [
  {
    pattern: /import\s*\{\s*MongoAdapter\s*\}\s*from\s*["']raw_lib["'];?/g,
    replacement: 'import { MongoAdapter } from "raw_lib/mongo";',
  },
  {
    pattern: /import\s*\{\s*RawQlEngine\s*\}\s*from\s*["']raw_lib["'];?/g,
    replacement: 'import { createRawQl } from "raw_lib";',
  },
  {
    pattern: /import\s*\{\s*RawQlEngine\s*,\s*([^}]+)\}\s*from\s*["']raw_lib["'];?/g,
    replacement: 'import { createRawQl, $1} from "raw_lib";',
  },
  {
    pattern: /new\s+MongoAdapter\(\s*([^){][^)]*)\)/g,
    replacement: "new MongoAdapter({ uri: $1 })",
  },
  {
    pattern: /new\s+RawQlEngine\(\s*([^)]+)\)/g,
    replacement: "createRawQl({ adapter: $1 })",
  },
];

const MANUAL_NOTES = [
  "RawQL 2.x removed adapter.registerModel(); pass the entity collection in each query instead.",
  "RawQlRequest/RawQlResponse types were replaced by Query<T> and Result<T>.",
  "RawLib now exports adapters as classes: new MongoAdapter({ uri }), new PostgresAdapter({ connectionString }), new SqliteAdapter({ filename }).",
  "Run `npm install raw_lib@^2.2.4` after migrating.",
];

export async function planMigrate(input: MigrateInput): Promise<MigrateResult> {
  const pkg = await readPackageJson(input.directory);
  if (!pkg) {
    throw new Error("No package.json found. Run `raw migrate` inside an existing project.");
  }

  const detected = detectFromPackageJson(pkg);
  const manifest = createManifest({
    name: pkg.name ?? path.basename(input.directory),
    blueprint: detected.blueprint,
    capabilities: detected.capabilities,
    packageManager: detected.blueprint.packageManager,
    version: input.version,
  });

  const plan: Plan = {
    root: input.directory,
    files: [
      {
        path: ".raw/project.json",
        action: "create",
        content: `${JSON.stringify(manifest, null, 2)}\n`,
        reason: "Migrated project manifest",
      },
      {
        path: ".raw/generated.json",
        action: "create",
        content: `${JSON.stringify({ schemaVersion: 2, files: {}, updatedAt: new Date().toISOString() }, null, 2)}\n`,
      },
    ],
    commands: [],
    warnings: [],
  };

  const report: string[] = [];
  const sourceRoot = path.join(input.directory, "src");
  for (const file of await walk(sourceRoot)) {
    if (!/\.(ts|tsx|js|mjs|cjs)$/.test(file)) continue;
    const original = await fs.readFile(file, "utf8");
    let content = original;
    const applied: string[] = [];

    for (const codemod of CODEMODS) {
      if (!codemod.pattern.test(content)) continue;
      codemod.pattern.lastIndex = 0;
      content = content.replace(codemod.pattern, codemod.replacement);
      applied.push(codemod.replacement);
    }

    if (content !== original) {
      plan.files.push({
        path: path.relative(input.directory, file),
        action: "update",
        content,
        reason: "Migrated RawLib 1.x API usage",
      });
      report.push(`Rewrote ${path.relative(input.directory, file)}`);
    }

    if (/RawQlRequest|RawQlResponse|registerModel\(/.test(content)) {
      plan.warnings.push({
        code: "MANUAL_MIGRATION",
        message: `${path.relative(input.directory, file)} still uses removed RawLib APIs`,
      });
    }
  }

  for (const note of MANUAL_NOTES) {
    plan.warnings.push({ code: "MIGRATION_NOTE", message: note });
  }

  if (detected.blueprint.database !== "none") {
    report.push(`Detected database: ${detected.blueprint.database}`);
  }
  if (detected.blueprint.apiStack) {
    report.push(`Detected API stack: ${detected.blueprint.apiStack}`);
  }

  return { plan, report };
}

async function walk(dir: string): Promise<string[]> {
  if (!(await fs.pathExists(dir))) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}
