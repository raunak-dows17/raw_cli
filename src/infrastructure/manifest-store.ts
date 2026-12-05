import path from "node:path";
import fs from "fs-extra";
import {
  GENERATED_FILE,
  type GeneratedManifest,
  generatedSchema,
  MANIFEST_FILE,
  manifestSchema,
  type ProjectManifest,
} from "../domain/manifest.js";
import { collectHashes } from "./files.js";

export async function readManifest(root: string): Promise<ProjectManifest | undefined> {
  const file = path.join(root, MANIFEST_FILE);
  if (!(await fs.pathExists(file))) return undefined;
  const raw = await fs.readJson(file);
  return manifestSchema.parse(raw);
}

export async function writeManifest(root: string, manifest: ProjectManifest): Promise<void> {
  const file = path.join(root, MANIFEST_FILE);
  await fs.ensureDir(path.dirname(file));
  await fs.writeJson(file, manifest, { spaces: 2 });
}

export async function readGenerated(root: string): Promise<GeneratedManifest | undefined> {
  const file = path.join(root, GENERATED_FILE);
  if (!(await fs.pathExists(file))) return undefined;
  const raw = await fs.readJson(file);
  return generatedSchema.parse(raw);
}

export async function writeGenerated(
  root: string,
  files: Record<string, string>,
): Promise<GeneratedManifest> {
  const generated: GeneratedManifest = {
    schemaVersion: 2,
    files,
    updatedAt: new Date().toISOString(),
  };
  const file = path.join(root, GENERATED_FILE);
  await fs.ensureDir(path.dirname(file));
  await fs.writeJson(file, generated, { spaces: 2 });
  return generated;
}

export async function updateGenerated(root: string, files: string[]): Promise<GeneratedManifest> {
  const existing = Object.fromEntries(
    Object.entries((await readGenerated(root))?.files ?? {}).filter(
      ([relative]) => !relative.startsWith(".raw/"),
    ),
  );
  const tracked = files.filter((relative) => !relative.startsWith(".raw/"));
  const hashes = await collectHashes(root, tracked);
  return writeGenerated(root, { ...existing, ...hashes });
}

/** Forget files that were deleted by a remove or upgrade plan. */
export async function removeGenerated(root: string, files: string[]): Promise<GeneratedManifest> {
  const existing = Object.fromEntries(
    Object.entries((await readGenerated(root))?.files ?? {}).filter(
      ([relative]) => !relative.startsWith(".raw/"),
    ),
  );
  for (const relative of files) delete existing[relative];
  return writeGenerated(root, existing);
}

export async function requireManifest(root: string): Promise<ProjectManifest> {
  const manifest = await readManifest(root);
  if (!manifest) {
    throw new Error(
      `No Raw project found at ${root}. Run \`raw init\` first or create a project with \`raw create\`.`,
    );
  }
  return manifest;
}
