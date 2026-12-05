import path from "node:path";
import fs from "fs-extra";
import { type CapabilityId, capabilityById } from "../domain/capabilities.js";
import type { Plan } from "../domain/plan.js";
import { appendImport, insertBeforeMarker } from "../infrastructure/code-editor.js";
import { mergeEnvFile } from "../infrastructure/env-file.js";
import { requireManifest } from "../infrastructure/manifest-store.js";
import {
  mergePackageJson,
  readPackageJson,
  serializePackageJson,
} from "../infrastructure/package-json.js";
import type { PackageFragment } from "../templates/builder.js";
import { buildCapability } from "../templates/capabilities.js";
import { applyLanguageToPlan, resolveSourcePath } from "./language.js";

export type AddCapabilitiesInput = {
  directory: string;
  ids: string[];
};

const API_CAPABILITIES = new Set([
  "rawlib",
  "prisma",
  "drizzle",
  "auth",
  "rawly",
  "uploads",
  "tests",
]);

export async function planAddCapabilities(input: AddCapabilitiesInput): Promise<Plan> {
  const manifest = await requireManifest(input.directory);
  const selected = new Set<CapabilityId>(manifest.capabilities as CapabilityId[]);
  const files = new Map<string, string>();
  const packageChanges = new Map<string, PackageFragment>();
  const env: Record<string, string> = {};
  const warnings: string[] = [];
  const apiBase = normalizeBase(manifest.paths.api);
  let ormChange: "rawlib" | "prisma" | "drizzle" | undefined;

  for (const rawId of expandIds(input.ids)) {
    const id = rawId.trim();
    if (!id) continue;
    const capability = capabilityById(id);
    if (!capability) {
      warnings.push(`Unknown capability "${id}" was ignored`);
      continue;
    }
    if (selected.has(capability.id)) {
      warnings.push(`Capability "${capability.id}" is already installed`);
      continue;
    }
    if (capability.id === "rawlib" || capability.id === "prisma" || capability.id === "drizzle") {
      ormChange = capability.id;
    }

    const install = (target: CapabilityId): void => {
      if (selected.has(target)) return;
      selected.add(target);
      const plan = buildCapability(target, manifest);
      for (const [filePath, content] of Object.entries(plan.files)) {
        files.set(capabilityPath(filePath, apiBase), content);
      }
      const packagePath =
        apiBase && API_CAPABILITIES.has(target) ? `${apiBase}/package.json` : "package.json";
      const fragment = packageChanges.get(packagePath) ?? {};
      mergePackage(fragment, plan.package);
      packageChanges.set(packagePath, fragment);
      Object.assign(env, plan.env);
      warnings.push(...plan.warnings);
    };

    for (const dependency of capability.requires) install(dependency);
    install(capability.id);
  }

  const changes: Plan["files"] = [...files.entries()].map(([filePath, content]) => ({
    path: filePath,
    action: "create" as const,
    content,
  }));

  await patchHttpApp(
    input.directory,
    apiBase,
    manifest.blueprint.apiStack,
    manifest.blueprint.language,
    selected,
    changes,
    warnings,
  );

  if (selected.has("auth")) {
    await ensureExpressAuthMiddleware(
      input.directory,
      apiBase,
      manifest.blueprint.apiStack,
      manifest.blueprint.language,
      changes,
    );
  }

  if (Object.keys(env).length > 0) {
    await appendEnv(input.directory, ".env", env, changes);
    await appendEnv(
      input.directory,
      ".env.example",
      Object.fromEntries(Object.keys(env).map((key) => [key, "replace-me"])),
      changes,
    );
    const envSchemaPath = apiBase ? `${apiBase}/src/config/env.ts` : "src/config/env.ts";
    await patchEnvSchema(input.directory, envSchemaPath, env, manifest.blueprint.language, changes);
  }

  for (const [packagePath, fragment] of packageChanges) {
    await writePackageChanges(input.directory, packagePath, fragment, changes, warnings);
  }

  const updatedManifest = {
    ...manifest,
    capabilities: [...selected].sort(),
    blueprint: ormChange ? { ...manifest.blueprint, orm: ormChange } : manifest.blueprint,
  };

  changes.push({
    path: ".raw/project.json",
    action: "update",
    content: `${JSON.stringify(updatedManifest, null, 2)}\n`,
  });

  for (const change of changes) {
    if (change.action !== "create") continue;
    if (await fs.pathExists(path.join(input.directory, change.path))) {
      warnings.push(`${change.path} already exists and will not be overwritten without --force`);
    }
  }

  return applyLanguageToPlan(
    {
      root: input.directory,
      files: changes,
      commands: [],
      warnings: warnings.map((message) => ({ code: "CAPABILITY_WARNING", message })),
    },
    manifest.blueprint.language,
  );
}

async function ensureExpressAuthMiddleware(
  directory: string,
  base: string,
  stack: string | null,
  language: "ts" | "js",
  changes: Plan["files"],
): Promise<void> {
  if (stack !== "express") return;
  const templatePath = base ? `${base}/src/http/middleware.ts` : "src/http/middleware.ts";
  const relative = await resolveSourcePath(directory, templatePath, language);
  const file = path.join(directory, relative);
  if (!(await fs.pathExists(file))) return;

  let content = await fs.readFile(file, "utf8");
  if (content.includes("export async function authenticate")) return;

  content = appendImport(content, 'import { auth } from "../infrastructure/auth.js";');
  const handler =
    language === "js"
      ? `export async function authenticate(req, _res, next) {
  const token = req.cookies?.raw_at;
  if (!token) return next(new AppError(401, "UNAUTHORIZED", "Sign in to continue"));
  const result = await auth.verify({ accessToken: token });
  if (!result.ok) return next(new AppError(401, "UNAUTHORIZED", result.error.message));
  req.user = result.data.user;
  next();
}
`
      : `export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = req.cookies?.raw_at as string | undefined;
  if (!token) return next(new AppError(401, "UNAUTHORIZED", "Sign in to continue"));
  const result = await auth.verify({ accessToken: token });
  if (!result.ok) return next(new AppError(401, "UNAUTHORIZED", result.error.message));
  req.user = result.data.user;
  next();
}
`;
  content = `${content.trimEnd()}

${handler}`;
  changes.push({ path: relative, action: "update", content });
}

async function patchHttpApp(
  directory: string,
  base: string,
  stack: string | null,
  language: "ts" | "js",
  selected: Set<CapabilityId>,
  changes: Plan["files"],
  warnings: string[],
): Promise<void> {
  if (!stack) return;

  if (stack === "nest") {
    if (!selected.has("auth") && !selected.has("rawly") && !selected.has("uploads")) return;
    const templatePath = base ? `${base}/src/app.module.ts` : "src/app.module.ts";
    const relative = await resolveSourcePath(directory, templatePath, language);
    const file = path.join(directory, relative);
    if (!(await fs.pathExists(file))) return;

    let content = await fs.readFile(file, "utf8");
    const modules: string[] = [];
    if (selected.has("auth") && !content.includes("AuthModule")) {
      content = appendImport(content, 'import { AuthModule } from "./auth/auth.module.js";');
      modules.push("AuthModule");
    }
    if (selected.has("rawly") && !content.includes("RawlyModule")) {
      content = appendImport(content, 'import { RawlyModule } from "./rawly/rawly.module.js";');
      modules.push("RawlyModule");
    }
    if (selected.has("uploads") && !content.includes("UploadsModule")) {
      content = appendImport(
        content,
        'import { UploadsModule } from "./uploads/uploads.module.js";',
      );
      modules.push("UploadsModule");
    }
    if (modules.length === 0) return;

    const patched = insertBeforeMarker(
      content,
      "// raw:feature-modules",
      modules.map((name) => `${name},`).join("\n"),
    );
    if (!patched.changed) {
      warnings.push(
        `Could not find // raw:feature-modules in ${relative}; register modules manually.`,
      );
      return;
    }
    changes.push({ path: relative, action: "update", content: patched.content });
    return;
  }

  const templatePath = base ? `${base}/src/http/app.ts` : "src/http/app.ts";
  const relative = await resolveSourcePath(directory, templatePath, language);
  const file = path.join(directory, relative);
  if (!(await fs.pathExists(file))) return;

  let content = await fs.readFile(file, "utf8");
  const mounts: string[] = [];

  if (selected.has("auth") && !content.includes("authRoutes")) {
    content = appendImport(content, 'import { authRoutes } from "./routes/auth.js";');
    mounts.push(
      stack === "express"
        ? 'app.use("/api/auth", authRoutes);'
        : stack === "fastify"
          ? 'await app.register(authRoutes, { prefix: "/api/auth" });'
          : 'app.route("/api/auth", authRoutes);',
    );
  }

  if (selected.has("rawly") && !content.includes("rawlyRoutes")) {
    content = appendImport(content, 'import { rawlyRoutes } from "./routes/rawly.js";');
    mounts.push(
      stack === "express"
        ? 'app.use("/api/rawly", rawlyRoutes);'
        : stack === "fastify"
          ? 'await app.register(rawlyRoutes, { prefix: "/api/rawly" });'
          : 'app.route("/api/rawly", rawlyRoutes);',
    );
  }

  if (selected.has("uploads") && !content.includes("uploadRoutes")) {
    if (stack === "express") {
      content = appendImport(content, 'import { uploadRoutes } from "./routes/uploads.js";');
      mounts.push('app.use("/api/uploads", uploadRoutes);');
      if (!content.includes('express.static("uploads")')) {
        mounts.push('app.use("/uploads", express.static("uploads"));');
      }
    } else if (stack === "fastify") {
      content = appendImport(content, 'import { uploadRoutes } from "./routes/uploads.js";');
      mounts.push('await app.register(uploadRoutes, { prefix: "/api/uploads" });');
    } else if (stack === "hono") {
      content = appendImport(content, 'import { uploadRoutes } from "./routes/uploads.js";');
      if (!content.includes("@hono/node-server/serve-static")) {
        content = appendImport(
          content,
          'import { serveStatic } from "@hono/node-server/serve-static";',
        );
      }
      mounts.push('app.route("/api/uploads", uploadRoutes);');
      if (!content.includes('serveStatic({ root: "./" })')) {
        mounts.push('app.use("/uploads/*", serveStatic({ root: "./" }));');
      }
    }
  }

  if (mounts.length === 0) return;

  const patched = insertBeforeMarker(content, "// raw:route-mounts", mounts.join("\n"));
  if (!patched.changed) {
    warnings.push(`Could not find // raw:route-mounts in ${relative}; mount routes manually.`);
    return;
  }
  changes.push({ path: relative, action: "update", content: patched.content });
}

function mergePackage(target: PackageFragment, source: PackageFragment): void {
  target.dependencies = { ...target.dependencies, ...source.dependencies };
  target.devDependencies = { ...target.devDependencies, ...source.devDependencies };
  target.scripts = { ...target.scripts, ...source.scripts };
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

function envSchemaLine(key: string, value: string): string {
  switch (key) {
    case "AUTH_SECRET":
      return '  AUTH_SECRET: z.string().min(16).default("development-secret-change-me"),';
    case "DATABASE_POOL_MAX":
      return "  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),";
    default:
      return `  ${key}: z.string().default("${escapeDefault(value)}"),`;
  }
}

function escapeDefault(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

async function patchEnvSchema(
  directory: string,
  templatePath: string,
  values: Record<string, string>,
  language: "ts" | "js",
  changes: Array<{ path: string; action: "create" | "update" | "delete"; content?: string }>,
): Promise<void> {
  const relative = await resolveSourcePath(directory, templatePath, language);
  const file = path.join(directory, relative);
  if (!(await fs.pathExists(file))) return;
  const existing = await fs.readFile(file, "utf8");
  const missing = Object.keys(values).filter((key) => !new RegExp(`\\b${key}\\s*:`).test(existing));
  if (missing.length === 0) return;
  const lines = missing.map((key) => envSchemaLine(key, values[key] ?? "")).join("\n");
  const updated = existing.replace(/\n\}\);\n/, `\n${lines}\n});\n`);
  if (updated === existing) return;
  changes.push({ path: relative, action: "update", content: updated });
}

async function writePackageChanges(
  directory: string,
  relative: string,
  fragment: PackageFragment,
  changes: Array<{ path: string; action: "create" | "update" | "delete"; content?: string }>,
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
  changes.push({
    path: relative,
    action: "update",
    content: serializePackageJson(mergePackageJson(pkg, fragment)),
  });
}

async function appendEnv(
  directory: string,
  relative: string,
  values: Record<string, string>,
  changes: Array<{ path: string; action: "create" | "update" | "delete"; content?: string }>,
): Promise<void> {
  const file = path.join(directory, relative);
  if (await fs.pathExists(file)) {
    const existing = await fs.readFile(file, "utf8");
    const merged = mergeEnvFile(existing, values);
    if (merged !== existing) {
      changes.push({ path: relative, action: "update", content: merged });
    }
    return;
  }
  changes.push({
    path: relative,
    action: "create",
    content: `${Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n")}\n`,
  });
}
