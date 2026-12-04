import path from "node:path";
import fs from "fs-extra";
import type { ProjectManifest } from "../domain/manifest.js";
import { GENERATED_FILE, MANIFEST_FILE } from "../domain/manifest.js";
import { hashFile } from "../infrastructure/files.js";
import { readManifest, writeGenerated } from "../infrastructure/manifest-store.js";
import { readPackageJson } from "../infrastructure/package-json.js";

export type CheckStatus = "ok" | "warn" | "error";

export type Check = {
  id: string;
  status: CheckStatus;
  message: string;
  fix?: string;
};

export type DoctorReport = {
  root: string;
  manifest?: ProjectManifest;
  checks: Check[];
  summary: { ok: number; warn: number; error: number };
};

export async function runDoctor(directory: string): Promise<DoctorReport> {
  const checks: Check[] = [];
  const manifest = await readManifest(directory);

  checks.push(
    manifest
      ? { id: "manifest", status: "ok", message: `Manifest found (${MANIFEST_FILE})` }
      : {
          id: "manifest",
          status: "error",
          message: "No Raw manifest found",
          fix: "Run `raw init` to create .raw/project.json",
        },
  );

  const pkg = await readPackageJson(directory);
  checks.push(
    pkg
      ? { id: "package", status: "ok", message: "package.json found" }
      : {
          id: "package",
          status: "error",
          message: "package.json is missing",
          fix: "Run `raw create` or add a package.json",
        },
  );

  const major = Number(process.versions.node.split(".")[0]);
  checks.push({
    id: "node",
    status: major >= 22 ? "ok" : "error",
    message: `Node ${process.versions.node} (requires >=22)`,
  });

  if (manifest && pkg) {
    const apiDirectory =
      manifest.paths.api && manifest.paths.api !== "."
        ? path.join(directory, manifest.paths.api)
        : directory;
    const apiPkg = apiDirectory === directory ? pkg : await readPackageJson(apiDirectory);
    const dependencies = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...apiPkg?.dependencies,
      ...apiPkg?.devDependencies,
    };
    const scripts = { ...pkg.scripts, ...apiPkg?.scripts };
    const envDirectory = apiPkg ? apiDirectory : directory;

    if (manifest.blueprint.database !== "none" && !dependencies.raw_lib) {
      checks.push({
        id: "rawlib",
        status: "warn",
        message: "The blueprint expects a database but raw_lib is not installed",
        fix: "Run `raw add rawlib`",
      });
    }

    if (manifest.capabilities.includes("tests") && !scripts.test) {
      checks.push({
        id: "tests-script",
        status: "warn",
        message: "The tests capability is recorded but no test script exists",
        fix: "Run `raw add tests`",
      });
    }

    if (!(await fs.pathExists(path.join(envDirectory, ".env")))) {
      checks.push({
        id: "env",
        status: "warn",
        message: "No .env file found",
        fix: "Copy .env.example to .env",
      });
    }

    const envPath = path.join(envDirectory, ".env");
    if (await fs.pathExists(envPath)) {
      const env = await fs.readFile(envPath, "utf8");
      if (manifest.capabilities.includes("auth")) {
        const secret = env.match(/^AUTH_SECRET=(.*)$/m)?.[1]?.trim() ?? "";
        checks.push({
          id: "auth-secret",
          status: secret.length >= 16 ? "ok" : "error",
          message:
            secret.length >= 16
              ? "AUTH_SECRET is present"
              : "AUTH_SECRET is missing or shorter than 16 characters",
          fix: "Generate a 32-byte secret and set AUTH_SECRET",
        });
      }
      if (manifest.blueprint.database !== "none" && !/^DATABASE_URL=/m.test(env)) {
        checks.push({
          id: "database-url",
          status: "warn",
          message: "DATABASE_URL is not set in .env",
          fix: "Run `raw add rawlib` or add DATABASE_URL manually",
        });
      }
    }
  }

  checks.push(...(await driftChecks(directory)));

  const summary = {
    ok: checks.filter((check) => check.status === "ok").length,
    warn: checks.filter((check) => check.status === "warn").length,
    error: checks.filter((check) => check.status === "error").length,
  };

  return { root: directory, manifest, checks, summary };
}

export async function driftChecks(directory: string): Promise<Check[]> {
  const file = path.join(directory, GENERATED_FILE);
  if (!(await fs.pathExists(file))) {
    return [
      {
        id: "generated",
        status: "warn",
        message: "No generated file index found",
        fix: "Run `raw doctor --fix` to rebuild .raw/generated.json",
      },
    ];
  }

  const generated = await fs.readJson(file);
  const files = (generated.files ?? {}) as Record<string, string>;
  const missing: string[] = [];
  const changed: string[] = [];

  for (const [relative, hash] of Object.entries(files)) {
    const current = await hashFile(path.join(directory, relative));
    if (!current) missing.push(relative);
    else if (current !== hash) changed.push(relative);
  }

  const checks: Check[] = [];
  if (missing.length > 0) {
    checks.push({
      id: "generated-missing",
      status: "warn",
      message: `${missing.length} generated file(s) are missing: ${missing.slice(0, 5).join(", ")}`,
      fix: "Run `raw diff` to inspect, then regenerate or restore the files",
    });
  }
  if (changed.length > 0) {
    checks.push({
      id: "generated-changed",
      status: "warn",
      message: `${changed.length} generated file(s) were edited locally: ${changed.slice(0, 5).join(", ")}`,
      fix: "Run `raw diff` to review local edits before upgrading",
    });
  }
  if (checks.length === 0) {
    checks.push({
      id: "generated",
      status: "ok",
      message: `${Object.keys(files).length} generated file(s) match their recorded hashes`,
    });
  }
  return checks;
}

export async function fixDoctor(directory: string): Promise<string[]> {
  const fixes: string[] = [];

  const generatedFile = path.join(directory, GENERATED_FILE);
  if (await fs.pathExists(generatedFile)) {
    const generated = await fs.readJson(generatedFile);
    const files = (generated.files ?? {}) as Record<string, string>;
    const hashes: Record<string, string> = {};
    for (const relative of Object.keys(files)) {
      const hash = await hashFile(path.join(directory, relative));
      if (hash) hashes[relative] = hash;
    }
    await writeGenerated(directory, hashes);
    fixes.push("Rebuilt .raw/generated.json from the files currently on disk");
  }

  const env = path.join(directory, ".env");
  const example = path.join(directory, ".env.example");
  if (!(await fs.pathExists(env)) && (await fs.pathExists(example))) {
    await fs.copy(example, env);
    fixes.push("Created .env from .env.example");
  }

  return fixes;
}
