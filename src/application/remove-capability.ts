import path from "node:path";
import fs from "fs-extra";
import { CAPABILITIES, type CapabilityId, capabilityById } from "../domain/capabilities.js";
import type { Plan } from "../domain/plan.js";
import { removeFunction, removeImport, removeLine } from "../infrastructure/code-editor.js";
import { removeEnvKeys, removeEnvSchemaKeys } from "../infrastructure/env-file.js";
import { requireManifest } from "../infrastructure/manifest-store.js";
import {
  type PackageJson,
  readPackageJson,
  serializePackageJson,
} from "../infrastructure/package-json.js";
import type { PackageFragment } from "../templates/builder.js";
import { buildCapability } from "../templates/capabilities.js";
import { languagePath, resolveSourcePath } from "./language.js";

export type RemoveCapabilitiesInput = {
  directory: string;
  ids: string[];
};

export async function planRemoveCapabilities(input: RemoveCapabilitiesInput): Promise<Plan> {
  const manifest = await requireManifest(input.directory);
  const installed = new Set<CapabilityId>(manifest.capabilities as CapabilityId[]);
  const warnings: string[] = [];
  const apiBase = normalizeBase(manifest.paths.api);

  const requested = new Set<CapabilityId>();
  for (const rawId of expandIds(input.ids)) {
    const capability = capabilityById(rawId.trim());
    if (!capability) {
      warnings.push(`Unknown capability "${rawId}" was ignored`);
      continue;
    }
    if (!installed.has(capability.id)) {
      warnings.push(`Capability "${capability.id}" is not installed`);
      continue;
    }
    requested.add(capability.id);
  }

  if (requested.size === 0) {
    return {
      root: input.directory,
      files: [],
      commands: [],
      warnings: warnings.map((message) => ({ code: "REMOVE_WARNING", message })),
    };
  }

  // Pull in dependents so we never leave a capability without its dependencies.
  const toRemove = new Set<CapabilityId>(requested);
  let changed = true;
  while (changed) {
    changed = false;
    for (const capability of CAPABILITIES) {
      if (!installed.has(capability.id) || toRemove.has(capability.id)) continue;
      if (capability.requires.some((dependency) => toRemove.has(dependency))) {
        toRemove.add(capability.id);
        warnings.push(
          `Removed dependent capability "${capability.id}" because it requires a removed capability`,
        );
        changed = true;
      }
    }
  }

  const remaining = [...installed].filter((id) => !toRemove.has(id));
  const removedPlans = [...toRemove].map((id) => ({
    id,
    plan: buildCapability(id, manifest),
  }));
  const remainingPlans = remaining.map((id) => buildCapability(id, manifest));

  const removedTestFiles = new Set(
    removedPlans
      .filter(({ id }) => id === "tests")
      .flatMap(({ plan }) =>
        Object.keys(plan.files).map((filePath) =>
          languagePath(capabilityPath(filePath, apiBase), manifest.blueprint.language),
        ),
      ),
  );
  const keepTestTooling =
    toRemove.has("tests") &&
    (await listTestFiles(input.directory, apiBase, manifest.blueprint.language)).some(
      (file) => !removedTestFiles.has(file),
    );

  const files: Plan["files"] = [];
  const envKeys = new Set<string>();
  const packageRemovals = new Map<string, PackageFragment>();

  for (const { id, plan } of removedPlans) {
    for (const filePath of Object.keys(plan.files)) {
      const templatePath = capabilityPath(filePath, apiBase);
      const relative = await resolveSourcePath(
        input.directory,
        templatePath,
        manifest.blueprint.language,
      );
      if (id === "tests" && keepTestTooling && relative.endsWith("vitest.config.ts")) continue;
      if (await fs.pathExists(path.join(input.directory, relative))) {
        files.push({ path: relative, action: "delete" });
      }
    }
    for (const key of Object.keys(plan.env)) envKeys.add(key);

    const packagePath = packagePathFor(plan.package, apiBase);
    if (packagePath) {
      const fragment = packageRemovals.get(packagePath) ?? {};
      mergePackage(fragment, id === "tests" && keepTestTooling ? {} : plan.package);
      packageRemovals.set(packagePath, fragment);
    }
  }

  if (keepTestTooling) {
    warnings.push(
      "Kept Vitest and the test script because other test files still use them; remove them manually if they are no longer needed",
    );
  }

  // Only remove a package entry if no remaining capability still needs it.
  const remainingFragments = new Map<string, PackageFragment>();
  for (const plan of remainingPlans) {
    const packagePath = packagePathFor(plan.package, apiBase);
    if (!packagePath) continue;
    const fragment = remainingFragments.get(packagePath) ?? {};
    mergePackage(fragment, plan.package);
    remainingFragments.set(packagePath, fragment);
  }

  for (const [packagePath, fragment] of packageRemovals) {
    const needed = remainingFragments.get(packagePath) ?? {};
    const trimmed: PackageFragment = {
      dependencies: withoutKeys(fragment.dependencies, needed.dependencies),
      devDependencies: withoutKeys(fragment.devDependencies, needed.devDependencies),
      scripts: withoutKeys(fragment.scripts, needed.scripts),
    };
    if (Object.keys(trimmed.dependencies ?? {}).length === 0) delete trimmed.dependencies;
    if (Object.keys(trimmed.devDependencies ?? {}).length === 0) delete trimmed.devDependencies;
    if (Object.keys(trimmed.scripts ?? {}).length === 0) delete trimmed.scripts;
    await writePackageRemoval(input.directory, packagePath, trimmed, files, warnings);
  }

  await unwireHttpApp(
    input.directory,
    apiBase,
    manifest.blueprint.apiStack,
    manifest.blueprint.language,
    toRemove,
    files,
  );

  if (toRemove.has("auth")) {
    await removeExpressAuthMiddleware(
      input.directory,
      apiBase,
      manifest.blueprint.apiStack,
      manifest.blueprint.language,
      files,
    );
  }

  if (envKeys.size > 0) {
    await removeEnv(input.directory, ".env", [...envKeys], files);
    await removeEnv(input.directory, ".env.example", [...envKeys], files);
    const envSchemaPath = apiBase ? `${apiBase}/src/config/env.ts` : "src/config/env.ts";
    await removeEnvSchema(
      input.directory,
      envSchemaPath,
      [...envKeys],
      manifest.blueprint.language,
      files,
    );
  }

  const updatedManifest = {
    ...manifest,
    capabilities: remaining.sort(),
    blueprint: nextBlueprint(manifest, remaining),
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

async function unwireHttpApp(
  directory: string,
  base: string,
  stack: string | null,
  language: "ts" | "js",
  removed: Set<CapabilityId>,
  files: Plan["files"],
): Promise<void> {
  if (!stack) return;

  if (stack === "nest") {
    const templatePath = base ? `${base}/src/app.module.ts` : "src/app.module.ts";
    const relative = await resolveSourcePath(directory, templatePath, language);
    const file = path.join(directory, relative);
    if (!(await fs.pathExists(file))) return;

    let content = await fs.readFile(file, "utf8");
    const modules: Array<[CapabilityId, string, string]> = [
      ["auth", "AuthModule", 'import { AuthModule } from "./auth/auth.module.js";'],
      ["rawly", "RawlyModule", 'import { RawlyModule } from "./rawly/rawly.module.js";'],
      ["uploads", "UploadsModule", 'import { UploadsModule } from "./uploads/uploads.module.js";'],
    ];
    for (const [id, name, statement] of modules) {
      if (!removed.has(id)) continue;
      content = removeImport(content, statement).content;
      content = removeLine(content, `${name},`).content;
    }
    files.push({ path: relative, action: "update", content });
    return;
  }

  const templatePath = base ? `${base}/src/http/app.ts` : "src/http/app.ts";
  const relative = await resolveSourcePath(directory, templatePath, language);
  const file = path.join(directory, relative);
  if (!(await fs.pathExists(file))) return;

  let content = await fs.readFile(file, "utf8");
  const routes: Array<[CapabilityId, string, string[]]> = [
    [
      "auth",
      'import { authRoutes } from "./routes/auth.js";',
      [
        'app.use("/api/auth", authRoutes);',
        'await app.register(authRoutes, { prefix: "/api/auth" });',
        'app.route("/api/auth", authRoutes);',
      ],
    ],
    [
      "rawly",
      'import { rawlyRoutes } from "./routes/rawly.js";',
      [
        'app.use("/api/rawly", rawlyRoutes);',
        'await app.register(rawlyRoutes, { prefix: "/api/rawly" });',
        'app.route("/api/rawly", rawlyRoutes);',
      ],
    ],
    [
      "uploads",
      'import { uploadRoutes } from "./routes/uploads.js";',
      [
        'app.use("/api/uploads", uploadRoutes);',
        'await app.register(uploadRoutes, { prefix: "/api/uploads" });',
        'app.route("/api/uploads", uploadRoutes);',
      ],
    ],
  ];

  for (const [id, statement, mounts] of routes) {
    if (!removed.has(id)) continue;
    content = removeImport(content, statement).content;
    for (const mount of mounts) content = removeLine(content, mount).content;
    if (id === "uploads") {
      content = removeLine(content, 'app.use("/uploads", express.static("uploads"));').content;
      content = removeLine(content, 'app.use("/uploads/*", serveStatic({ root: "./" }));').content;
      content = removeImport(
        content,
        'import { serveStatic } from "@hono/node-server/serve-static";',
      ).content;
    }
  }

  files.push({ path: relative, action: "update", content });
}

async function removeExpressAuthMiddleware(
  directory: string,
  base: string,
  stack: string | null,
  language: "ts" | "js",
  files: Plan["files"],
): Promise<void> {
  if (stack !== "express") return;
  const templatePath = base ? `${base}/src/http/middleware.ts` : "src/http/middleware.ts";
  const relative = await resolveSourcePath(directory, templatePath, language);
  const file = path.join(directory, relative);
  if (!(await fs.pathExists(file))) return;

  let content = await fs.readFile(file, "utf8");
  content = removeFunction(content, "export async function authenticate").content;
  content = removeImport(content, 'import { auth } from "../infrastructure/auth.js";').content;
  files.push({ path: relative, action: "update", content });
}

async function removeEnv(
  directory: string,
  relative: string,
  keys: string[],
  files: Plan["files"],
): Promise<void> {
  const file = path.join(directory, relative);
  if (!(await fs.pathExists(file))) return;
  const existing = await fs.readFile(file, "utf8");
  const updated = removeEnvKeys(existing, keys);
  if (updated !== existing) files.push({ path: relative, action: "update", content: updated });
}

async function removeEnvSchema(
  directory: string,
  templatePath: string,
  keys: string[],
  language: "ts" | "js",
  files: Plan["files"],
): Promise<void> {
  const relative = await resolveSourcePath(directory, templatePath, language);
  const file = path.join(directory, relative);
  if (!(await fs.pathExists(file))) return;
  const existing = await fs.readFile(file, "utf8");
  const updated = removeEnvSchemaKeys(existing, keys);
  if (updated !== existing) files.push({ path: relative, action: "update", content: updated });
}

async function writePackageRemoval(
  directory: string,
  relative: string,
  fragment: PackageFragment,
  files: Plan["files"],
  warnings: string[],
): Promise<void> {
  const hasChanges =
    Object.keys(fragment.dependencies ?? {}).length > 0 ||
    Object.keys(fragment.devDependencies ?? {}).length > 0 ||
    Object.keys(fragment.scripts ?? {}).length > 0;
  if (!hasChanges) return;

  const pkg = await readPackageJson(path.join(directory, path.dirname(relative)));
  if (!pkg) {
    warnings.push(`No ${relative} found; dependency changes were not written`);
    return;
  }

  const updated: PackageJson = {
    ...pkg,
    dependencies: dropKeys(pkg.dependencies, fragment.dependencies),
    devDependencies: dropKeys(pkg.devDependencies, fragment.devDependencies),
    scripts: dropKeys(pkg.scripts, fragment.scripts),
  };
  if (updated.dependencies && Object.keys(updated.dependencies).length === 0) {
    delete updated.dependencies;
  }
  if (updated.devDependencies && Object.keys(updated.devDependencies).length === 0) {
    delete updated.devDependencies;
  }
  if (updated.scripts && Object.keys(updated.scripts).length === 0) delete updated.scripts;
  files.push({ path: relative, action: "update", content: serializePackageJson(updated) });
}

function dropKeys(
  target: Record<string, string> | undefined,
  keys: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!target) return target;
  if (!keys) return target;
  const result = { ...target };
  for (const key of Object.keys(keys)) delete result[key];
  return result;
}

function withoutKeys(
  keys: Record<string, string> | undefined,
  needed: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!keys) return undefined;
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(keys)) {
    if (!needed?.[key]) result[key] = value;
  }
  return result;
}

function mergePackage(target: PackageFragment, source: PackageFragment): void {
  target.dependencies = { ...target.dependencies, ...source.dependencies };
  target.devDependencies = { ...target.devDependencies, ...source.devDependencies };
  target.scripts = { ...target.scripts, ...source.scripts };
}

function packagePathFor(fragment: PackageFragment, apiBase: string): string | undefined {
  const hasApiPackage =
    Object.keys(fragment.dependencies ?? {}).length > 0 ||
    Object.keys(fragment.devDependencies ?? {}).length > 0 ||
    Object.keys(fragment.scripts ?? {}).length > 0;
  if (!hasApiPackage) return undefined;
  return apiBase ? `${apiBase}/package.json` : "package.json";
}

function normalizeBase(value: string | undefined): string {
  return !value || value === "." ? "" : value.replace(/\/+$/, "");
}

function expandIds(ids: string[]): string[] {
  return ids
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);
}

function nextBlueprint(
  manifest: Awaited<ReturnType<typeof requireManifest>>,
  remaining: CapabilityId[],
): typeof manifest.blueprint {
  if (remaining.includes("prisma")) return { ...manifest.blueprint, orm: "prisma" };
  if (remaining.includes("drizzle")) return { ...manifest.blueprint, orm: "drizzle" };
  if (remaining.includes("rawlib")) return { ...manifest.blueprint, orm: "rawlib" };
  if (manifest.blueprint.database === "none") return { ...manifest.blueprint, orm: "none" };
  return { ...manifest.blueprint, orm: "none" };
}

async function listTestFiles(
  directory: string,
  base: string,
  language: "ts" | "js",
): Promise<string[]> {
  const root = path.join(directory, base, "tests");
  if (!(await fs.pathExists(root))) return [];
  const entries = await fs.readdir(root, { withFileTypes: true });
  const suffix = language === "js" ? ".test.js" : ".test.ts";
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
    .map((entry) => `${base ? `${base}/` : ""}tests/${entry.name}`);
}

function capabilityPath(filePath: string, base: string): string {
  if (!base) return filePath;
  if (
    filePath.startsWith("src/") ||
    filePath.startsWith("tests/") ||
    filePath.startsWith("prisma/") ||
    filePath === "vitest.config.ts" ||
    filePath === "drizzle.config.ts"
  ) {
    return `${base}/${filePath}`;
  }
  return filePath;
}
