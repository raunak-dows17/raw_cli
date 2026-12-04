import { z } from "zod";
import { blueprintSchema } from "./blueprint.js";

export const MANIFEST_SCHEMA_VERSION = 2;
export const MANIFEST_DIR = ".raw";
export const MANIFEST_FILE = `${MANIFEST_DIR}/project.json`;
export const GENERATED_FILE = `${MANIFEST_DIR}/generated.json`;

export const manifestSchema = z.object({
  schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION),
  name: z.string().min(1),
  createdAt: z.string(),
  createdWith: z.string(),
  templateVersion: z.string(),
  blueprint: blueprintSchema,
  paths: z
    .object({
      api: z.string().optional(),
      web: z.string().optional(),
    })
    .default({}),
  capabilities: z.array(z.string()),
  resources: z.array(z.string()).default([]),
  packageManager: z.enum(["npm", "pnpm", "yarn", "bun"]),
});

export type ProjectManifest = z.infer<typeof manifestSchema>;

export const generatedSchema = z.object({
  schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION),
  files: z.record(z.string(), z.string()),
  updatedAt: z.string(),
});

export type GeneratedManifest = z.infer<typeof generatedSchema>;

export function createManifest(input: {
  name: string;
  blueprint: ProjectManifest["blueprint"];
  capabilities: string[];
  packageManager: ProjectManifest["packageManager"];
  version: string;
  paths?: ProjectManifest["paths"];
}): ProjectManifest {
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    name: input.name,
    createdAt: new Date().toISOString(),
    createdWith: `raw_cli@${input.version}`,
    templateVersion: input.version,
    blueprint: input.blueprint,
    paths: input.paths ?? {},
    capabilities: [...new Set(input.capabilities)].sort(),
    resources: [],
    packageManager: input.packageManager,
  };
}
