import { describe, expect, it } from "vitest";
import { normalizeBlueprint } from "../src/domain/blueprint";
import { defaultCapabilities, resolveCapabilities } from "../src/domain/capabilities";

describe("blueprint", () => {
  it("defaults an API preset to Express and Postgres", () => {
    const blueprint = normalizeBlueprint({ preset: "api" });
    expect(blueprint).toMatchObject({
      preset: "api",
      apiStack: "express",
      webStack: null,
      database: "postgres",
      auth: "none",
      ui: "none",
    });
  });

  it("defaults a web preset to Next with no database", () => {
    const blueprint = normalizeBlueprint({ preset: "web" });
    expect(blueprint).toMatchObject({
      preset: "web",
      apiStack: null,
      webStack: "next",
      database: "none",
      auth: "none",
    });
  });

  it("rejects unknown languages", () => {
    expect(() => normalizeBlueprint({ preset: "api", language: "rust" as never })).toThrow(
      /Unknown language/,
    );
  });

  it("builds a fullstack preset from explicit stacks", () => {
    const blueprint = normalizeBlueprint({
      preset: "fullstack",
      apiStack: "fastify",
      webStack: "react",
      database: "mongo",
      auth: "rawlib",
      packageManager: "pnpm",
    });
    expect(blueprint.apiStack).toBe("fastify");
    expect(blueprint.webStack).toBe("react");
    expect(blueprint.packageManager).toBe("pnpm");
  });

  it("rejects a stack that does not match the preset target", () => {
    const blueprint = normalizeBlueprint({ preset: "api", stack: "next" });
    expect(blueprint.apiStack).toBe("express");
  });
});

describe("capabilities", () => {
  it("pulls in dependencies", () => {
    const blueprint = normalizeBlueprint({ preset: "api", auth: "rawlib" });
    const { capabilities } = resolveCapabilities(["auth"], blueprint);
    expect(capabilities).toEqual(expect.arrayContaining(["auth", "rawlib", "rawly"]));
  });

  it("drops data capabilities when there is no database", () => {
    const blueprint = normalizeBlueprint({ preset: "web" });
    const { capabilities, warnings } = resolveCapabilities(["rawlib"], blueprint);
    expect(capabilities).not.toContain("rawlib");
    expect(warnings.join(" ")).toMatch(/no database/);
  });

  it("defaults tests for new projects", () => {
    const blueprint = normalizeBlueprint({ preset: "api" });
    expect(defaultCapabilities(blueprint)).toContain("tests");
  });
});
