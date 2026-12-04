#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "raw-smoke-"));
const cli = path.join(process.cwd(), "dist", "index.js");

function run(args, cwd = root) {
  return execFileSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, RAW_NO_PROMPTS: "1" },
  });
}

try {
  run([
    "create",
    "smoke-api",
    "--preset",
    "api",
    "--stack",
    "express",
    "--db",
    "postgres",
    "--no-install",
    "--no-git",
    "--yes",
  ]);

  const project = path.join(root, "smoke-api");
  const expected = [
    "package.json",
    ".raw/project.json",
    "src/server.ts",
    "src/http/app.ts",
    "src/infrastructure/db.ts",
  ];
  for (const relative of expected) {
    if (!fs.existsSync(path.join(project, relative))) {
      throw new Error(`Missing generated file: ${relative}`);
    }
  }

  run(
    ["g", "resource", "post", "--fields", "title:string, body:text", "--tests", "--yes"],
    project,
  );
  for (const relative of [
    "src/domain/entities/post.ts",
    "src/infrastructure/repositories/raw-post-repository.ts",
    "src/http/routes/posts.ts",
  ]) {
    if (!fs.existsSync(path.join(project, relative))) {
      throw new Error(`Missing generated resource file: ${relative}`);
    }
  }

  const doctor = run(["doctor", "--json"], project);
  const report = JSON.parse(doctor);
  if (report.summary.error > 0) {
    throw new Error(`Doctor reported ${report.summary.error} error(s)`);
  }

  const inspected = JSON.parse(run(["inspect", "--json"], project));
  if (!inspected.resources.includes("posts")) {
    throw new Error("Inspect did not report the generated resource");
  }

  console.log("smoke: ok");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
