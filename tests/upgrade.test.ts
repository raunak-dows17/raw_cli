import os from "node:os";
import path from "node:path";
import fs from "fs-extra";
import { afterEach, describe, expect, it } from "vitest";
import { planCreateProject } from "../src/application/create-project";
import { planUpgradeProject } from "../src/application/upgrade";
import { normalizeBlueprint } from "../src/domain/blueprint";
import { applyPlan } from "../src/infrastructure/files";
import { updateGenerated } from "../src/infrastructure/manifest-store";

const roots: string[] = [];

async function project(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "raw-cli-upgrade-"));
  roots.push(root);
  const blueprint = normalizeBlueprint({
    preset: "api",
    apiStack: "express",
    database: "postgres",
    auth: "rawlib",
  });
  await applyPlan(
    planCreateProject({
      name: "demo",
      directory: root,
      blueprint,
      capabilities: ["rawlib", "auth", "tests"],
      version: "2.0.0",
    }),
  ).then((result) => updateGenerated(root, result.written));
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.remove(root)));
});

describe("planUpgradeProject", () => {
  it("restores missing files and updates generated source", async () => {
    const root = await project();
    const envBefore = await fs.readFile(path.join(root, ".env"), "utf8");
    const pkgBefore = await fs.readFile(path.join(root, "package.json"), "utf8");

    await fs.remove(path.join(root, "src/server.ts"));
    await fs.writeFile(path.join(root, "src/domain/errors.ts"), "// stale\n");
    await fs.remove(path.join(root, "biome.json"));

    const result = await planUpgradeProject({ directory: root, version: "2.1.0" });
    expect(result.outdated).toBe(true);
    expect(result.changed).toContain("src/server.ts");
    expect(result.changed).toContain("src/domain/errors.ts");
    expect(result.changed).toContain("biome.json");

    await applyPlan(result.plan);

    expect(await fs.pathExists(path.join(root, "src/server.ts"))).toBe(true);
    expect(await fs.pathExists(path.join(root, "biome.json"))).toBe(true);
    expect(await fs.readFile(path.join(root, "src/domain/errors.ts"), "utf8")).not.toBe(
      "// stale\n",
    );

    // User-owned files are never rewritten by an upgrade.
    expect(await fs.readFile(path.join(root, ".env"), "utf8")).toBe(envBefore);
    expect(await fs.readFile(path.join(root, "package.json"), "utf8")).toBe(pkgBefore);

    const manifest = await fs.readJson(path.join(root, ".raw/project.json"));
    expect(manifest.templateVersion).toBe("2.1.0");
  });

  it("does not overwrite patched wiring files", async () => {
    const root = await project();
    const app = path.join(root, "src/http/app.ts");
    const content = await fs.readFile(app, "utf8");
    await fs.writeFile(app, `${content}// custom\n`);

    const result = await planUpgradeProject({ directory: root, version: "2.1.0" });
    expect(result.changed).not.toContain("src/http/app.ts");
  });
});
