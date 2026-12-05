import path from "node:path";
import fs from "fs-extra";
import type { CapabilityId } from "../domain/capabilities.js";
import type { Plan } from "../domain/plan.js";
import { readGenerated, requireManifest } from "../infrastructure/manifest-store.js";
import { buildProject } from "../templates/project.js";
import { applyLanguageToPlan } from "./language.js";

export type UpgradeProjectInput = {
  directory: string;
  version: string;
};

export type UpgradeProjectResult = {
  plan: Plan;
  outdated: boolean;
  changed: string[];
  warnings: string[];
};

/**
 * Re-render the current blueprint and return a plan that restores or updates
 * generated files only. Files that Raw never generated are left untouched.
 */
export async function planUpgradeProject(
  input: UpgradeProjectInput,
): Promise<UpgradeProjectResult> {
  const manifest = await requireManifest(input.directory);
  const generated = await readGenerated(input.directory);
  const tracked = new Set(Object.keys(generated?.files ?? {}));
  const warnings: string[] = [];

  const { plan: templatePlan, warnings: templateWarnings } = buildProject({
    name: manifest.name,
    blueprint: manifest.blueprint,
    capabilities: manifest.capabilities as CapabilityId[],
  });
  // Render the current templates in the language the project was created with.
  const languagePlan = applyLanguageToPlan(templatePlan, manifest.blueprint.language);

  const files: Plan["files"] = [];
  for (const change of languagePlan.files) {
    if (change.content === undefined) continue;
    const absolute = path.join(input.directory, change.path);
    const exists = await fs.pathExists(absolute);

    if (!exists) {
      files.push({
        path: change.path,
        action: "create",
        content: change.content,
        reason: tracked.has(change.path)
          ? "Restore a missing generated file"
          : "Add a generated file introduced by a newer template",
      });
      continue;
    }

    // Never rewrite files that users or generators edit. Their content is
    // tracked so `doctor` can detect drift, but a template upgrade must not
    // discard secrets, dependencies, schemas, or resource routes.
    if (isProtectedPath(change.path)) continue;
    if (!tracked.has(change.path)) continue;

    const current = await fs.readFile(absolute, "utf8");
    if (current === change.content) continue;

    files.push({
      path: change.path,
      action: "update",
      content: change.content,
      reason: "Generated file differs from the current template",
    });
  }

  if (tracked.size === 0) {
    warnings.push(
      "No generated files are tracked yet. Run `raw doctor --fix` to rebuild the generated manifest, then run `raw upgrade` again.",
    );
  }

  const outdated = manifest.templateVersion !== input.version;
  files.push({
    path: ".raw/project.json",
    action: "update",
    content: `${JSON.stringify({ ...manifest, templateVersion: input.version }, null, 2)}\n`,
  });

  for (const warning of templateWarnings) {
    warnings.push(warning);
  }

  return {
    plan: {
      root: input.directory,
      files,
      commands: [],
      warnings: warnings.map((message) => ({ code: "UPGRADE_WARNING", message })),
    },
    outdated,
    changed: files.map((file) => file.path),
    warnings,
  };
}

/**
 * Files that templates generate once but users or generators then edit. Upgrade
 * restores them when missing, but never overwrites them.
 */
function isProtectedPath(relative: string): boolean {
  const file = relative.replaceAll("\\", "/");
  const base = file.split("/").pop() ?? file;

  if (
    [
      "package.json",
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
      "bun.lockb",
      ".env",
      ".env.example",
      ".gitignore",
      ".editorconfig",
      ".nvmrc",
      "README.md",
      "biome.json",
      "turbo.json",
      "angular.json",
      "svelte.config.js",
      "next-env.d.ts",
    ].includes(base)
  ) {
    return true;
  }

  if (/^tsconfig.*\.json$/.test(base)) return true;
  if (/^(next|vite|nuxt|astro|svelte|drizzle)\.config\.[cm]?[jt]s$/.test(base)) return true;
  if (file.endsWith("schema.prisma")) return true;
  if (file.endsWith("src/infrastructure/schema.ts")) return true;
  if (file.endsWith("src/infrastructure/schema.js")) return true;
  if (file.endsWith("src/features/index.ts") || file.endsWith("src/features/index.js")) return true;
  if (file.endsWith("src/http/app.ts") || file.endsWith("src/http/app.js")) return true;
  if (file.endsWith("src/app.module.ts") || file.endsWith("src/app.module.js")) return true;
  if (file.endsWith("src/config/env.ts") || file.endsWith("src/config/env.js")) return true;
  if (file.startsWith("packages/contracts/")) return true;

  return false;
}
