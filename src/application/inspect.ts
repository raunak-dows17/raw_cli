import path from "node:path";
import fs from "fs-extra";
import { requireManifest } from "../infrastructure/manifest-store.js";
import { readPackageJson } from "../infrastructure/package-json.js";

export type ProjectInspection = {
  name: string;
  blueprint: unknown;
  capabilities: string[];
  resources: string[];
  packageManager: string;
  layers: Record<string, boolean>;
  routes: Array<{ method: string; path: string; file: string }>;
  scripts: Record<string, string>;
  files: number;
};

const ROUTE_PATTERNS: Array<{ method: string; regex: RegExp }> = [
  { method: "GET", regex: /\.get\(\s*["'`]([^"'`]+)["'`]/g },
  { method: "POST", regex: /\.post\(\s*["'`]([^"'`]+)["'`]/g },
  { method: "PATCH", regex: /\.patch\(\s*["'`]([^"'`]+)["'`]/g },
  { method: "PUT", regex: /\.put\(\s*["'`]([^"'`]+)["'`]/g },
  { method: "DELETE", regex: /\.delete\(\s*["'`]([^"'`]+)["'`]/g },
];

export async function inspectProject(directory: string): Promise<ProjectInspection> {
  const manifest = await requireManifest(directory);
  const pkg = await readPackageJson(directory);

  const layers: Record<string, boolean> = {};
  for (const layer of ["domain", "application", "infrastructure", "http", "features"]) {
    layers[layer] = await fs.pathExists(path.join(directory, "src", layer));
  }

  const routes: ProjectInspection["routes"] = [];
  const roots = ["src"].map((root) => path.join(directory, root));
  for (const root of roots) {
    for (const file of await walk(root)) {
      if (!file.endsWith(".ts")) continue;
      const content = await fs.readFile(file, "utf8");
      for (const pattern of ROUTE_PATTERNS) {
        pattern.regex.lastIndex = 0;
        let match = pattern.regex.exec(content);
        while (match) {
          routes.push({
            method: pattern.method,
            path: match[1] ?? "",
            file: path.relative(directory, file),
          });
          match = pattern.regex.exec(content);
        }
      }
    }
  }

  return {
    name: manifest.name,
    blueprint: manifest.blueprint,
    capabilities: manifest.capabilities,
    resources: manifest.resources,
    packageManager: manifest.packageManager,
    layers,
    routes: routes.sort((a, b) => `${a.file}${a.path}`.localeCompare(`${b.file}${b.path}`)),
    scripts: pkg?.scripts ?? {},
    files: (await walk(path.join(directory, "src"))).length,
  };
}

async function walk(dir: string): Promise<string[]> {
  if (!(await fs.pathExists(dir))) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}
