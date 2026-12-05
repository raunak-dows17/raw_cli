import path from "node:path";
import fs from "fs-extra";
import type { FieldSpec } from "../domain/fields.js";
import { resourceNames } from "../domain/naming.js";
import type { Plan } from "../domain/plan.js";
import { insertBeforeMarker, mergeNamedImport } from "../infrastructure/code-editor.js";
import { requireManifest } from "../infrastructure/manifest-store.js";
import { buildResource } from "../templates/resource/index.js";
import { applyLanguageToPlan, resolveSourcePath } from "./language.js";

export type GenerateResourceInput = {
  directory: string;
  name: string;
  fields: FieldSpec[];
  withUi?: boolean;
  withTests?: boolean;
  force?: boolean;
};

export async function planGenerateResource(input: GenerateResourceInput): Promise<Plan> {
  const manifest = await requireManifest(input.directory);
  const names = resourceNames(input.name);
  const result = buildResource({
    name: input.name,
    fields: input.fields,
    blueprint: manifest.blueprint,
    capabilities: manifest.capabilities as never[],
    withUi: input.withUi,
    withTests: input.withTests,
  });

  const changes: Plan["files"] = [];
  const warnings = result.warnings.map((message) => ({ code: "GENERATE_WARNING", message }));

  const apiBase = appBase(manifest.paths.api);
  const webBase = appBase(manifest.paths.web);

  for (const [filePath, content] of Object.entries({
    ...prefixFiles(result.files, apiBase),
    ...prefixFiles(result.frontendFiles, webBase),
  })) {
    const exists = await fs.pathExists(path.join(input.directory, filePath));
    if (exists && !input.force) {
      warnings.push({
        code: "FILE_EXISTS",
        message: `${filePath} already exists; rerun with --force to overwrite`,
      });
      continue;
    }
    changes.push({ path: filePath, action: exists ? "update" : "create", content });
  }

  const registry = await patchRegistry(
    input.directory,
    manifest.blueprint.apiStack,
    names,
    manifest.blueprint.language,
    apiBase,
  );
  if (registry) {
    if (registry.warning) warnings.push({ code: "GENERATE_WARNING", message: registry.warning });
    if (registry.change) changes.push(registry.change);
  }

  if (result.schema) {
    const templatePath = apiBase ? `${apiBase}/${result.schema.path}` : result.schema.path;
    const relative = await resolveSourcePath(
      input.directory,
      templatePath,
      manifest.blueprint.language,
    );
    const file = path.join(input.directory, relative);
    if (!(await fs.pathExists(file))) {
      warnings.push({
        code: "GENERATE_WARNING",
        message: `${relative} was not found; add the ${manifest.blueprint.orm} model manually`,
      });
    } else {
      let content = await fs.readFile(file, "utf8");
      if (result.schema.importLine) {
        content = mergeNamedImport(content, result.schema.importLine).content;
      }
      const updated = insertBeforeMarker(content, result.schema.marker, result.schema.content);
      if (!updated.changed) {
        warnings.push({
          code: "GENERATE_WARNING",
          message: `${relative} has no ${result.schema.marker} marker; add the model manually`,
        });
      } else if (updated.content !== (await fs.readFile(file, "utf8"))) {
        changes.push({ path: relative, action: "update", content: updated.content });
      }
    }
  }

  const updatedManifest = {
    ...manifest,
    resources: [...new Set([...manifest.resources, names.kebabPlural])].sort(),
  };
  changes.push({
    path: ".raw/project.json",
    action: "update",
    content: `${JSON.stringify(updatedManifest, null, 2)}\n`,
  });

  if (input.withUi && !manifest.blueprint.webStack) {
    warnings.push({
      code: "GENERATE_WARNING",
      message: "--ui was requested but this project has no web stack; UI files were skipped",
    });
  }

  return applyLanguageToPlan(
    { root: input.directory, files: changes, commands: [], warnings },
    manifest.blueprint.language,
  );
}

type Names = ReturnType<typeof resourceNames>;

function appBase(value: string | undefined): string {
  return !value || value === "." ? "" : value.replace(/\/+$/, "");
}

function prefixFiles(files: Record<string, string>, base: string): Record<string, string> {
  if (!base) return files;
  return Object.fromEntries(
    Object.entries(files).map(([filePath, content]) => [`${base}/${filePath}`, content]),
  );
}

async function patchRegistry(
  directory: string,
  stack: string | null,
  names: Names,
  language: "ts" | "js",
  base = "",
): Promise<{ change?: Plan["files"][number]; warning?: string } | undefined> {
  if (stack === "express" || stack === "fastify" || stack === "hono") {
    const templatePath = base ? `${base}/src/features/index.ts` : "src/features/index.ts";
    const relative = await resolveSourcePath(directory, templatePath, language);
    const file = path.join(directory, relative);
    if (!(await fs.pathExists(file))) {
      return { warning: `${relative} was not found; register the routes manually` };
    }
    let content = await fs.readFile(file, "utf8");

    const importLine = `import { ${names.camelPlural}Routes } from "../http/routes/${names.kebabPlural}.js";`;
    const routeLine =
      stack === "express"
        ? `featureRoutes.use("/${names.kebabPlural}", ${names.camelPlural}Routes);`
        : stack === "fastify"
          ? `await app.register(${names.camelPlural}Routes, { prefix: "/${names.kebabPlural}" });`
          : `featureRoutes.route("/${names.kebabPlural}", ${names.camelPlural}Routes);`;

    const withImport = insertBeforeMarker(content, "// raw:feature-imports", importLine);
    content = withImport.content;
    const withRoute = insertBeforeMarker(content, "// raw:feature-routes", routeLine);
    content = withRoute.content;

    if (!withImport.changed && !withRoute.changed) {
      return { warning: `${relative} has no raw markers; register the routes manually` };
    }
    return { change: { path: relative, action: "update", content } };
  }

  if (stack === "nest") {
    const templatePath = base ? `${base}/src/app.module.ts` : "src/app.module.ts";
    const relative = await resolveSourcePath(directory, templatePath, language);
    const file = path.join(directory, relative);
    if (!(await fs.pathExists(file))) {
      return { warning: `${relative} was not found; register the module manually` };
    }
    let content = await fs.readFile(file, "utf8");
    const importLine = `import { ${names.pascalPlural}Module } from "./${names.kebabPlural}/${names.kebabPlural}.module.js";`;
    const withImport = insertBeforeMarker(content, "// raw:feature-imports", importLine);
    content = withImport.content;
    const withModule = insertBeforeMarker(
      content,
      "// raw:feature-modules",
      `${names.pascalPlural}Module,`,
    );
    content = withModule.content;

    if (!withImport.changed && !withModule.changed) {
      return { warning: `${relative} has no raw markers; register the module manually` };
    }
    return { change: { path: relative, action: "update", content } };
  }

  return undefined;
}
