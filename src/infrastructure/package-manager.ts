import path from "node:path";
import { execa } from "execa";
import fs from "fs-extra";
import { type PackageManager, packageManagerSchema } from "../domain/blueprint.js";

const LOCKFILES: Array<[string, PackageManager]> = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lockb", "bun"],
  ["bun.lock", "bun"],
  ["package-lock.json", "npm"],
];

export async function detectPackageManager(root: string): Promise<PackageManager | undefined> {
  for (const [lockfile, manager] of LOCKFILES) {
    if (await fs.pathExists(path.join(root, lockfile))) return manager;
  }
  const packageJson = path.join(root, "package.json");
  if (await fs.pathExists(packageJson)) {
    const pkg = await fs.readJson(packageJson);
    const declared = packageManagerSchema.safeParse(String(pkg.packageManager ?? "").split("@")[0]);
    if (declared.success) return declared.data;
  }
  return undefined;
}

export function installCommand(
  manager: PackageManager,
  offline = false,
): {
  command: string;
  args: string[];
} {
  switch (manager) {
    case "pnpm":
      return { command: "pnpm", args: offline ? ["install", "--offline"] : ["install"] };
    case "yarn":
      return { command: "yarn", args: offline ? ["install", "--offline"] : ["install"] };
    case "bun":
      return { command: "bun", args: ["install"] };
    default:
      return { command: "npm", args: offline ? ["install", "--offline"] : ["install"] };
  }
}

export function addCommand(
  manager: PackageManager,
  packages: string[],
  dev: boolean,
): { command: string; args: string[] } {
  switch (manager) {
    case "pnpm":
      return { command: "pnpm", args: ["add", ...(dev ? ["-D"] : []), ...packages] };
    case "yarn":
      return { command: "yarn", args: ["add", ...(dev ? ["-D"] : []), ...packages] };
    case "bun":
      return { command: "bun", args: ["add", ...(dev ? ["-d"] : []), ...packages] };
    default:
      return { command: "npm", args: ["install", ...(dev ? ["--save-dev"] : []), ...packages] };
  }
}

export async function runCommand(
  command: string,
  args: string[],
  options: { cwd?: string; optional?: boolean; stdio?: "inherit" | "pipe" } = {},
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const result = await execa(command, args, {
      cwd: options.cwd,
      stdio: options.stdio ?? "inherit",
      reject: false,
    });
    return {
      ok: result.exitCode === 0,
      stdout: String(result.stdout ?? ""),
      stderr: String(result.stderr ?? ""),
    };
  } catch (error) {
    if (options.optional) return { ok: false, stdout: "", stderr: String(error) };
    throw error;
  }
}

export async function runScript(
  manager: PackageManager,
  script: string,
  cwd: string,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const args = manager === "npm" ? ["run", script] : ["run", script];
  return runCommand(manager, args, { cwd });
}

export async function initGit(root: string): Promise<boolean> {
  if (await fs.pathExists(path.join(root, ".git"))) return false;
  const result = await runCommand("git", ["init", "-q"], {
    cwd: root,
    stdio: "pipe",
    optional: true,
  });
  return result.ok;
}
