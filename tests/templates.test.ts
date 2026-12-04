import { describe, expect, it } from "vitest";
import { normalizeBlueprint } from "../src/domain/blueprint";
import { parseFields } from "../src/domain/fields";
import { buildProject } from "../src/templates/project";
import { buildResource } from "../src/templates/resource";

describe("buildProject", () => {
  it("scaffolds a single Express API", () => {
    const blueprint = normalizeBlueprint({
      preset: "api",
      apiStack: "express",
      database: "postgres",
    });
    const { plan } = buildProject({
      name: "demo-api",
      blueprint,
      capabilities: ["rawlib", "tests"],
    });
    const paths = plan.files.map((file) => file.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "package.json",
        "src/server.ts",
        "src/http/app.ts",
        "src/infrastructure/db.ts",
        "src/features/index.ts",
        "tests/health.test.ts",
      ]),
    );
    const db = plan.files.find((file) => file.path === "src/infrastructure/db.ts");
    expect(db?.content).toContain("PostgresAdapter");
    expect(db?.content).toContain('from "raw_lib/postgres"');
  });

  it("scaffolds a monorepo with workspace packages", () => {
    const blueprint = normalizeBlueprint({
      preset: "monorepo",
      apiStack: "fastify",
      webStack: "next",
      database: "postgres",
    });
    const { plan } = buildProject({
      name: "platform",
      blueprint,
      capabilities: ["rawlib", "tests"],
    });
    const paths = plan.files.map((file) => file.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "package.json",
        "turbo.json",
        "apps/api/package.json",
        "apps/web/package.json",
        "packages/contracts/package.json",
        "apps/api/src/http/app.ts",
        "apps/web/app/page.tsx",
      ]),
    );
    const root = plan.files.find((file) => file.path === "package.json");
    expect(root?.content).toContain('"workspaces"');
    expect(root?.content).toContain('"turbo"');
  });

  it("does not generate a nested package.json for a single app", () => {
    const blueprint = normalizeBlueprint({ preset: "web", webStack: "react" });
    const { plan } = buildProject({ name: "web", blueprint, capabilities: ["tests"] });
    expect(plan.files.filter((file) => file.path === "package.json")).toHaveLength(1);
  });
});

describe("buildResource", () => {
  it("generates a clean-architecture resource with correct imports", () => {
    const blueprint = normalizeBlueprint({
      preset: "api",
      apiStack: "express",
      database: "postgres",
    });
    const { files } = buildResource({
      name: "post",
      fields: parseFields("title:string, body:text:optional"),
      blueprint,
      capabilities: ["rawlib"],
      withTests: true,
    });

    expect(Object.keys(files)).toEqual(
      expect.arrayContaining([
        "src/domain/entities/post.ts",
        "src/domain/repositories/post-repository.ts",
        "src/application/dto/post.ts",
        "src/application/use-cases/posts/create-post.ts",
        "src/infrastructure/repositories/raw-post-repository.ts",
        "src/http/routes/posts.ts",
        "tests/posts.route.test.ts",
      ]),
    );

    const useCase = files["src/application/use-cases/posts/create-post.ts"];
    expect(useCase).toContain("../../../domain/repositories/post-repository.js");

    const repository = files["src/infrastructure/repositories/raw-post-repository.ts"];
    expect(repository).toContain('entity: "posts"');
    expect(repository).toContain("result.meta?.page?.total");
  });

  it("generates frontend files separately from backend files", () => {
    const blueprint = normalizeBlueprint({
      preset: "fullstack",
      apiStack: "express",
      webStack: "next",
      database: "postgres",
    });
    const { files, frontendFiles } = buildResource({
      name: "post",
      fields: parseFields("title:string"),
      blueprint,
      capabilities: ["rawlib"],
      withUi: true,
    });

    expect(Object.keys(files).some((file) => file.startsWith("src/features"))).toBe(false);
    expect(Object.keys(frontendFiles)).toEqual(
      expect.arrayContaining([
        "src/features/posts/types/post.ts",
        "src/features/posts/api/posts.ts",
        "app/posts/page.tsx",
      ]),
    );
  });
});
