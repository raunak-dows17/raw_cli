import path from "node:path";
import fs from "fs-extra";
import type { PackageFragment } from "../templates/builder.js";

export type PackageJson = {
  name?: string;
  version?: string;
  type?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
};

export async function readPackageJson(root: string): Promise<PackageJson | undefined> {
  const file = path.join(root, "package.json");
  if (!(await fs.pathExists(file))) return undefined;
  return fs.readJson(file);
}

export function mergePackageJson(pkg: PackageJson, fragment: PackageFragment): PackageJson {
  return {
    ...pkg,
    scripts: sort({ ...pkg.scripts, ...fragment.scripts }),
    dependencies: sort({ ...pkg.dependencies, ...fragment.dependencies }),
    devDependencies: sort({ ...pkg.devDependencies, ...fragment.devDependencies }),
  };
}

export function serializePackageJson(pkg: PackageJson): string {
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

function sort(input: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(input ?? {}).sort(([a], [b]) => a.localeCompare(b)));
}
