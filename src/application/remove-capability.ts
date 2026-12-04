import path from "node:path";
import fs from "fs-extra";
import { CAPABILITIES, type CapabilityId, capabilityById } from "../domain/capabilities.js";
import type { Plan } from "../domain/plan.js";
import { requireManifest } from "../infrastructure/manifest-store.js";

export type RemoveCapabilitiesInput = {
  directory: string;
  ids: string[];
};

const FILES: Partial<Record<CapabilityId, string[]>> = {
  docker: ["Dockerfile", ".dockerignore", "compose.yaml"],
  ci: [".github/workflows/ci.yml"],
  tests: ["vitest.config.ts", "tests/health.test.ts"],
  uploads: ["src/http/routes/uploads.ts"],
  rawlib: ["src/infrastructure/db.ts"],
  auth: ["src/infrastructure/auth.ts"],
  rawly: ["src/infrastructure/rawly.ts"],
};

export async function planRemoveCapabilities(input: RemoveCapabilitiesInput): Promise<Plan> {
  const manifest = await requireManifest(input.directory);
  const selected = new Set<CapabilityId>(manifest.capabilities as CapabilityId[]);
  const warnings: string[] = [];
  const files: Plan["files"] = [];

  for (const rawId of input.ids) {
    const capability = capabilityById(rawId.trim());
    if (!capability) {
      warnings.push(`Unknown capability "${rawId}" was ignored`);
      continue;
    }
    if (!selected.has(capability.id)) {
      warnings.push(`Capability "${capability.id}" is not installed`);
      continue;
    }

    const dependents = CAPABILITIES.filter(
      (candidate) => selected.has(candidate.id) && candidate.requires.includes(capability.id),
    );
    for (const dependent of dependents) {
      selected.delete(dependent.id);
      warnings.push(
        `Removed dependent capability "${dependent.id}" because it requires "${capability.id}"`,
      );
      for (const file of FILES[dependent.id] ?? []) files.push({ path: file, action: "delete" });
    }

    selected.delete(capability.id);
    for (const file of FILES[capability.id] ?? []) {
      if (await fs.pathExists(path.join(input.directory, file))) {
        files.push({ path: file, action: "delete" });
      }
    }
  }

  const updatedManifest = {
    ...manifest,
    capabilities: [...selected].sort(),
  };
  files.push({
    path: ".raw/project.json",
    action: "update",
    content: `${JSON.stringify(updatedManifest, null, 2)}\n`,
  });

  return {
    root: input.directory,
    files,
    commands: [],
    warnings: warnings.map((message) => ({ code: "REMOVE_WARNING", message })),
  };
}
