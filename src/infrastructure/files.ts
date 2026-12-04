import { createHash } from "node:crypto";
import path from "node:path";
import fs from "fs-extra";
import type { Conflict, FileChange, Plan, PlanWarning } from "../domain/plan.js";

export type ApplyOptions = {
  force?: boolean;
  dryRun?: boolean;
  onFile?: (change: FileChange, status: "write" | "skip" | "conflict" | "delete") => void;
};

export type ApplyResult = {
  written: string[];
  skipped: string[];
  deleted: string[];
  conflicts: Conflict[];
  warnings: PlanWarning[];
};

export function hashContent(content: string): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

export async function hashFile(filePath: string): Promise<string | undefined> {
  try {
    return hashContent(await fs.readFile(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

export async function applyPlan(plan: Plan, options: ApplyOptions = {}): Promise<ApplyResult> {
  const result: ApplyResult = {
    written: [],
    skipped: [],
    deleted: [],
    conflicts: [],
    warnings: [...plan.warnings],
  };

  for (const change of plan.files) {
    const absolute = path.join(plan.root, change.path);
    const exists = await fs.pathExists(absolute);

    if (change.action === "delete") {
      if (!exists) {
        result.skipped.push(change.path);
        options.onFile?.(change, "skip");
        continue;
      }
      if (!options.dryRun) await fs.remove(absolute);
      result.deleted.push(change.path);
      options.onFile?.(change, "delete");
      continue;
    }

    if (change.content === undefined) {
      result.warnings.push({
        code: "EMPTY_FILE",
        message: `${change.path} has no content and was skipped`,
      });
      continue;
    }

    if (exists) {
      const current = await fs.readFile(absolute, "utf8");
      if (current === change.content) {
        result.skipped.push(change.path);
        options.onFile?.(change, "skip");
        continue;
      }
      if (change.action === "create" && !options.force) {
        result.conflicts.push({
          path: change.path,
          reason: "File already exists and differs from the generated content",
        });
        options.onFile?.(change, "conflict");
        continue;
      }
    }

    if (!options.dryRun) {
      await fs.ensureDir(path.dirname(absolute));
      const temporary = `${absolute}.raw-tmp-${process.pid}`;
      await fs.writeFile(temporary, change.content, "utf8");
      await fs.move(temporary, absolute, { overwrite: true });
    }
    result.written.push(change.path);
    options.onFile?.(change, "write");
  }

  return result;
}

export async function readTextIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

export async function writeText(filePath: string, content: string): Promise<void> {
  await fs.ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, content, "utf8");
}

export async function pathExists(filePath: string): Promise<boolean> {
  return fs.pathExists(filePath);
}

export async function isEmptyDirectory(dir: string): Promise<boolean> {
  if (!(await fs.pathExists(dir))) return true;
  const entries = await fs.readdir(dir);
  return entries.filter((entry) => entry !== ".DS_Store" && entry !== ".git").length === 0;
}

export async function collectHashes(
  root: string,
  files: string[],
): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  for (const relative of [...new Set(files)].sort()) {
    const hash = await hashFile(path.join(root, relative));
    if (hash) hashes[relative] = hash;
  }
  return hashes;
}
