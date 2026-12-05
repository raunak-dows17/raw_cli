import os from "node:os";
import path from "node:path";
import fs from "fs-extra";
import { afterEach, describe, expect, it } from "vitest";
import { planAddCapabilities } from "../src/application/add-capability";
import { planCreateProject } from "../src/application/create-project";
import { planRemoveCapabilities } from "../src/application/remove-capability";
import { normalizeBlueprint } from "../src/domain/blueprint";
import { applyPlan } from "../src/infrastructure/files";

const roots: string[] = [];

async function project(
  preset: "api" | "monorepo" = "api",
  apiStack: "express" | "fastify" | "hono" | "nest" = "express",
): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "raw-cli-capability-"));
  roots.push(root);
  const blueprint = normalizeBlueprint({
    preset,
    apiStack,
    webStack: preset === "monorepo" ? "next" : undefined,
    database: "postgres",
  });
  const plan = planCreateProject({
    name: "demo",
    directory: root,
    blueprint,
    capabilities: ["rawlib", "tests"],
    version: "2.0.0",
  });
  await applyPlan(plan);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.remove(root)));
});

describe("planAddCapabilities", () => {
  it("adds auth routes, middleware, and env schema entries", async () => {
    const root = await project();
    const plan = await planAddCapabilities({ directory: root, ids: ["auth"] });
    const files = new Map(plan.files.map((file) => [file.path, file.content ?? ""]));

    expect(files.has("src/infrastructure/auth.ts")).toBe(true);
    expect(files.has("src/http/routes/auth.ts")).toBe(true);
    expect(files.has("src/types/express.d.ts")).toBe(true);
    expect(files.get("src/config/env.ts")).toContain("AUTH_SECRET");
    expect(files.get("src/http/app.ts")).toContain('app.use("/api/auth", authRoutes);');
    expect(files.get("src/http/middleware.ts")).toContain("export async function authenticate");
  });

  it("resolves dependencies and writes the manifest once", async () => {
    const root = await project();
    const plan = await planAddCapabilities({ directory: root, ids: ["rawly"] });
    const manifest = plan.files.find((file) => file.path === ".raw/project.json");

    expect(manifest?.content).toContain('"rawly"');
    expect(manifest?.content).toContain('"auth"');
    expect(manifest?.content).toContain('"rawlib"');
    expect(plan.files.filter((file) => file.path === ".raw/project.json")).toHaveLength(1);
  });

  it("prefixes API files and package changes in a monorepo", async () => {
    const root = await project("monorepo");
    const plan = await planAddCapabilities({ directory: root, ids: ["auth"] });
    const paths = plan.files.map((file) => file.path);

    expect(paths).toContain("apps/api/src/infrastructure/auth.ts");
    expect(paths).toContain("apps/api/src/http/routes/auth.ts");
    expect(paths).toContain("apps/api/package.json");
    expect(paths).not.toContain("src/infrastructure/auth.ts");
  });

  it("wires uploads for express", async () => {
    const root = await project();
    const plan = await planAddCapabilities({ directory: root, ids: ["uploads"] });
    const files = new Map(plan.files.map((file) => [file.path, file.content ?? ""]));

    expect(files.get("src/http/routes/uploads.ts")).toContain("multer");
    expect(files.get("src/http/app.ts")).toContain('app.use("/api/uploads", uploadRoutes);');
    expect(files.get("src/http/app.ts")).toContain('express.static("uploads")');
  });

  it("wires uploads for fastify", async () => {
    const root = await project("api", "fastify");
    const plan = await planAddCapabilities({ directory: root, ids: ["uploads"] });
    const files = new Map(plan.files.map((file) => [file.path, file.content ?? ""]));

    expect(files.get("src/http/routes/uploads.ts")).toContain("@fastify/multipart");
    expect(files.get("src/http/app.ts")).toContain(
      'await app.register(uploadRoutes, { prefix: "/api/uploads" });',
    );
  });

  it("wires uploads for hono", async () => {
    const root = await project("api", "hono");
    const plan = await planAddCapabilities({ directory: root, ids: ["uploads"] });
    const files = new Map(plan.files.map((file) => [file.path, file.content ?? ""]));

    expect(files.get("src/http/routes/uploads.ts")).toContain("c.req.parseBody()");
    expect(files.get("src/http/app.ts")).toContain('app.route("/api/uploads", uploadRoutes);');
    expect(files.get("src/http/app.ts")).toContain('serveStatic({ root: "./" })');
  });

  it("wires uploads for nest", async () => {
    const root = await project("api", "nest");
    const plan = await planAddCapabilities({ directory: root, ids: ["uploads"] });
    const files = new Map(plan.files.map((file) => [file.path, file.content ?? ""]));

    expect(files.has("src/uploads/uploads.module.ts")).toBe(true);
    expect(files.get("src/uploads/uploads.controller.ts")).toContain("UploadsController");
    expect(files.get("src/app.module.ts")).toContain("UploadsModule");
  });

  it("switches the manifest ORM when an ORM capability is added", async () => {
    const root = await project();
    const plan = await planAddCapabilities({ directory: root, ids: ["prisma"] });
    const manifest = JSON.parse(
      plan.files.find((file) => file.path === ".raw/project.json")?.content ?? "{}",
    ) as { blueprint?: { orm?: string } };

    expect(manifest.blueprint?.orm).toBe("prisma");
    expect(plan.files.map((file) => file.path)).toContain("prisma/schema.prisma");
  });
});

describe("planRemoveCapabilities", () => {
  it("unwires auth and its dependents from the app, env, and manifest", async () => {
    const root = await project();
    await applyPlan(await planAddCapabilities({ directory: root, ids: ["auth", "uploads"] }));

    const plan = await planRemoveCapabilities({ directory: root, ids: ["auth"] });
    const files = new Map(plan.files.map((file) => [file.path, file.content ?? ""]));
    const deleted = plan.files.filter((file) => file.action === "delete").map((file) => file.path);

    expect(deleted).toEqual(
      expect.arrayContaining([
        "src/infrastructure/auth.ts",
        "src/http/routes/auth.ts",
        // uploads requires auth, so it is removed as a dependent capability
        "src/http/routes/uploads.ts",
      ]),
    );
    expect(files.get("src/http/app.ts")).not.toContain("authRoutes");
    expect(files.get("src/http/app.ts")).not.toContain("uploadRoutes");
    expect(files.get("src/http/middleware.ts")).not.toContain("authenticate");
    expect(files.get(".env")).not.toContain("AUTH_SECRET");
    expect(files.get("src/config/env.ts")).not.toContain("AUTH_SECRET");
    const manifest = JSON.parse(files.get(".raw/project.json") ?? "{}") as {
      capabilities?: string[];
    };
    expect(manifest.capabilities).not.toContain("auth");
    expect(manifest.capabilities).not.toContain("uploads");
  });

  it("removes JavaScript files using their .js paths", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "raw-cli-capability-js-"));
    roots.push(root);
    const blueprint = normalizeBlueprint({
      preset: "api",
      apiStack: "express",
      database: "postgres",
      language: "js",
    });
    await applyPlan(
      planCreateProject({
        name: "demo",
        directory: root,
        blueprint,
        capabilities: ["rawlib", "auth", "tests"],
        version: "2.1.0",
      }),
    );

    const plan = await planRemoveCapabilities({ directory: root, ids: ["auth"] });
    const deleted = plan.files.filter((file) => file.action === "delete").map((file) => file.path);
    expect(deleted).toContain("src/http/routes/auth.js");
    expect(deleted).toContain("src/infrastructure/auth.js");
    const app = plan.files.find((file) => file.path === "src/http/app.js");
    expect(app?.content).not.toContain("authRoutes");
  });
});
