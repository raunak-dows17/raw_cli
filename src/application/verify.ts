import { requireManifest } from "../infrastructure/manifest-store.js";
import { readPackageJson } from "../infrastructure/package-json.js";
import { runCommand } from "../infrastructure/package-manager.js";

export type VerifyStep = {
  script: string;
  ok: boolean;
  skipped: boolean;
  output?: string;
};

export type VerifyResult = {
  ok: boolean;
  steps: VerifyStep[];
};

const ORDER = ["lint", "typecheck", "test", "build"];

export async function verifyProject(
  directory: string,
  options: { only?: string[] } = {},
): Promise<VerifyResult> {
  const manifest = await requireManifest(directory);
  const pkg = await readPackageJson(directory);
  const scripts = pkg?.scripts ?? {};
  const manager = manifest.packageManager;

  const steps: VerifyStep[] = [];
  const wanted = options.only?.length ? options.only : ORDER;

  for (const script of wanted) {
    if (!scripts[script]) {
      steps.push({ script, ok: true, skipped: true });
      continue;
    }
    const result = await runCommand(manager, ["run", script], {
      cwd: directory,
      stdio: "pipe",
      optional: true,
    });
    steps.push({
      script,
      ok: result.ok,
      skipped: false,
      output: result.ok ? undefined : `${result.stdout}\n${result.stderr}`.trim(),
    });
    if (!result.ok) break;
  }

  return { ok: steps.every((step) => step.ok), steps };
}
