import path from "node:path";
import fs from "fs-extra";
import { GENERATED_FILE } from "../domain/manifest.js";
import { hashFile } from "../infrastructure/files.js";

export type DiffEntry = {
  path: string;
  status: "unchanged" | "modified" | "missing";
};

export async function diffProject(directory: string): Promise<DiffEntry[]> {
  const file = path.join(directory, GENERATED_FILE);
  if (!(await fs.pathExists(file))) {
    throw new Error("No generated file index found. Run `raw init` first.");
  }

  const generated = await fs.readJson(file);
  const files = (generated.files ?? {}) as Record<string, string>;
  const entries: DiffEntry[] = [];

  for (const [relative, hash] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const current = await hashFile(path.join(directory, relative));
    if (!current) entries.push({ path: relative, status: "missing" });
    else if (current !== hash) entries.push({ path: relative, status: "modified" });
    else entries.push({ path: relative, status: "unchanged" });
  }

  return entries;
}
