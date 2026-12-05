import { describe, expect, it } from "vitest";
import { applyLanguageToPlan } from "../src/application/language";
import { normalizeBlueprint } from "../src/domain/blueprint";
import type { Plan } from "../src/domain/plan";
import { buildProject } from "../src/templates/project";

describe("applyLanguageToPlan", () => {
  it("renders TypeScript templates as JavaScript", () => {
    const blueprint = normalizeBlueprint({
      preset: "api",
      apiStack: "express",
      database: "postgres",
      language: "js",
    });
    const { plan } = buildProject({
      name: "js-api",
      blueprint,
      capabilities: ["rawlib", "tests"],
    });
    const jsPlan = applyLanguageToPlan(plan, "js");
    const paths = jsPlan.files.map((file) => file.path);

    expect(paths).toEqual(
      expect.arrayContaining([
        "src/server.js",
        "src/http/app.js",
        "src/infrastructure/db.js",
        "tests/health.test.js",
        "package.json",
      ]),
    );
    expect(paths.some((file) => file.endsWith(".ts"))).toBe(false);
    expect(paths).not.toContain("tsconfig.json");

    const app = jsPlan.files.find((file) => file.path === "src/http/app.js");
    expect(app?.content).not.toContain(": Request");
    expect(app?.content).not.toContain("Promise<void>");

    const pkg = JSON.parse(
      jsPlan.files.find((file) => file.path === "package.json")?.content ?? "{}",
    ) as { scripts?: Record<string, string>; devDependencies?: Record<string, string> };
    expect(pkg.scripts?.dev).toBe("node --watch src/server.js");
    expect(pkg.scripts?.start).toBe("node src/server.js");
    expect(pkg.scripts?.build).toBeUndefined();
    expect(pkg.scripts?.typecheck).toBeUndefined();
    expect(pkg.devDependencies?.typescript).toBeUndefined();
    expect(pkg.devDependencies?.tsx).toBeUndefined();
  });

  it("keeps TypeScript plans untouched", () => {
    const plan: Plan = {
      root: "/tmp",
      commands: [],
      warnings: [],
      files: [{ path: "src/a.ts", action: "create", content: "export const a: number = 1;\n" }],
    };
    expect(applyLanguageToPlan(plan, "ts")).toBe(plan);
  });
});
