import path from "node:path";
import type { Blueprint } from "../domain/blueprint.js";
import type { CapabilityId } from "../domain/capabilities.js";
import { createManifest } from "../domain/manifest.js";
import type { Plan } from "../domain/plan.js";
import { buildProject } from "../templates/project.js";
import { applyLanguageToPlan } from "./language.js";

export type CreateProjectInput = {
  name: string;
  /** Absolute directory that will contain the project. */
  directory: string;
  blueprint: Blueprint;
  capabilities: CapabilityId[];
  version: string;
};

export function planCreateProject(input: CreateProjectInput): Plan {
  const { plan, warnings } = buildProject({
    name: input.name,
    blueprint: input.blueprint,
    capabilities: input.capabilities,
  });

  // Templates are TypeScript-authored. Strip types for --language js before
  // the plan is written so every generated file exists in the chosen language.
  const languagePlan = applyLanguageToPlan(plan, input.blueprint.language);
  plan.files = languagePlan.files;

  const multi = input.blueprint.preset !== "api" && input.blueprint.preset !== "web";
  const paths = multi
    ? { api: "apps/api", web: "apps/web" }
    : input.blueprint.apiStack
      ? { api: "." }
      : { web: "." };

  const manifest = createManifest({
    name: input.name,
    blueprint: input.blueprint,
    capabilities: input.capabilities,
    packageManager: input.blueprint.packageManager,
    version: input.version,
    paths,
  });

  plan.root = input.directory;
  plan.files.push({
    path: ".raw/project.json",
    action: "create",
    content: `${JSON.stringify(manifest, null, 2)}\n`,
    reason: "Project manifest",
  });
  plan.files.push({
    path: ".raw/generated.json",
    action: "create",
    content: `${JSON.stringify({ schemaVersion: 2, files: {}, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    reason: "Generated file hashes",
  });

  for (const warning of warnings) {
    plan.warnings.push({ code: "TEMPLATE_WARNING", message: warning });
  }

  return plan;
}

export function defaultProjectDirectory(cwd: string, name: string): string {
  return path.resolve(cwd, name);
}
