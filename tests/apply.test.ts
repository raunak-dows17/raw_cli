import os from "node:os";
import path from "node:path";
import fs from "fs-extra";
import { afterEach, describe, expect, it } from "vitest";
import { normalizeBlueprint } from "../src/domain/blueprint";
import { createManifest } from "../src/domain/manifest";
import { applyPlan } from "../src/infrastructure/files";
import { updateGenerated, writeManifest } from "../src/infrastructure/manifest-store";

const roots: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "raw-cli-test-"));
  roots.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => fs.remove(dir)));
});

describe("applyPlan", () => {
  it("writes new files and skips identical ones", async () => {
    const root = await tempDir();
    const plan = {
      root,
      files: [{ path: "hello.txt", action: "create" as const, content: "hi\n" }],
      commands: [],
      warnings: [],
    };

    const first = await applyPlan(plan);
    expect(first.written).toEqual(["hello.txt"]);
    expect(await fs.readFile(path.join(root, "hello.txt"), "utf8")).toBe("hi\n");

    const second = await applyPlan(plan);
    expect(second.skipped).toEqual(["hello.txt"]);
  });

  it("reports conflicts instead of overwriting user edits", async () => {
    const root = await tempDir();
    await fs.writeFile(path.join(root, "hello.txt"), "user content\n");

    const plan = {
      root,
      files: [{ path: "hello.txt", action: "create" as const, content: "generated\n" }],
      commands: [],
      warnings: [],
    };

    const result = await applyPlan(plan);
    expect(result.conflicts).toHaveLength(1);
    expect(await fs.readFile(path.join(root, "hello.txt"), "utf8")).toBe("user content\n");

    const forced = await applyPlan(plan, { force: true });
    expect(forced.written).toEqual(["hello.txt"]);
    expect(await fs.readFile(path.join(root, "hello.txt"), "utf8")).toBe("generated\n");
  });

  it("dry-run never writes", async () => {
    const root = await tempDir();
    const plan = {
      root,
      files: [{ path: "hello.txt", action: "create" as const, content: "hi\n" }],
      commands: [],
      warnings: [],
    };
    const result = await applyPlan(plan, { dryRun: true });
    expect(result.written).toEqual(["hello.txt"]);
    expect(await fs.pathExists(path.join(root, "hello.txt"))).toBe(false);
  });
});

describe("manifest", () => {
  it("round-trips and excludes .raw from generated hashes", async () => {
    const root = await tempDir();
    const manifest = createManifest({
      name: "demo",
      blueprint: normalizeBlueprint({ preset: "api" }),
      capabilities: ["tests"],
      packageManager: "npm",
      version: "2.0.0",
      paths: { api: "." },
    });
    await writeManifest(root, manifest);
    await fs.writeFile(path.join(root, "file.ts"), "export const x = 1;\n");

    const generated = await updateGenerated(root, ["file.ts", ".raw/project.json"]);
    expect(Object.keys(generated.files)).toEqual(["file.ts"]);
  });
});
