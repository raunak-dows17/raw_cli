import path from "node:path";
import fs from "fs-extra";
import ts from "typescript";
import type { Language } from "../domain/blueprint.js";
import type { Plan } from "../domain/plan.js";

/**
 * Rewrite a TypeScript-authored plan into JavaScript when the project was
 * created with `--language js`. Templates stay TypeScript-only; the
 * TypeScript compiler strips types here so every scaffold uses one source.
 */
export function applyLanguageToPlan(plan: Plan, language: Language): Plan {
  if (language !== "js") return plan;

  const files = plan.files
    .map((file) => {
      if (file.content === undefined) return file;

      const transformed = transformFile(file.path, file.content);
      return {
        ...file,
        path: transformed.path,
        content: rewriteSourceReferences(transformed.content),
      };
    })
    .filter((file) => !(isTsconfig(file.path) && file.content === ""));

  return { ...plan, files };
}

type TransformedFile = {
  path: string;
  content: string;
};

/** Map a TypeScript source path to the file name used by the target language. */
export function languagePath(filePath: string, language: Language): string {
  if (language !== "js") return filePath;
  if (filePath.endsWith(".d.ts")) return filePath;
  if (filePath.endsWith(".tsx")) return filePath.replace(/\.tsx$/, ".jsx");
  if (filePath.endsWith(".ts")) return filePath.replace(/\.ts$/, ".js");
  return filePath;
}

/**
 * Find the on-disk file for a template path. JavaScript projects have `.js`
 * and `.jsx` files, so capability patchers must look up the real extension.
 */
export async function resolveSourcePath(
  directory: string,
  relative: string,
  language: Language,
): Promise<string> {
  const candidates = language === "js" ? [languagePath(relative, language), relative] : [relative];
  for (const candidate of candidates) {
    if (await fs.pathExists(path.join(directory, candidate))) return candidate;
  }
  return relative;
}

function transformFile(filePath: string, content: string): TransformedFile {
  if (filePath.endsWith(".d.ts")) return { path: filePath, content };

  // Generated config files need framework-specific JavaScript extensions.
  if (filePath.endsWith("next.config.ts")) {
    return {
      path: filePath.replace(/\.ts$/, ".mjs"),
      content: transpile(content, filePath, false),
    };
  }

  if (filePath.endsWith(".tsx")) {
    return {
      path: filePath.replace(/\.tsx$/, ".jsx"),
      content: transpile(content, filePath, true),
    };
  }

  if (filePath.endsWith(".ts")) {
    return {
      path: filePath.replace(/\.ts$/, ".js"),
      content: transpile(content, filePath, false),
    };
  }

  if (filePath.endsWith(".vue") || filePath.endsWith(".svelte")) {
    return { path: filePath, content: transformSingleFileComponent(content) };
  }

  if (filePath.endsWith(".astro")) {
    return { path: filePath, content: transformAstroComponent(content) };
  }

  if (isPackageJson(filePath)) {
    return { path: filePath, content: transformPackageJson(content) };
  }

  // A JavaScript project does not need TypeScript project references.
  if (isTsconfig(filePath)) return { path: filePath, content: "" };

  return { path: filePath, content };
}

function transpile(content: string, fileName: string, jsx: boolean): string {
  const result = ts.transpileModule(content, {
    fileName,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: jsx ? ts.JsxEmit.Preserve : ts.JsxEmit.None,
      esModuleInterop: true,
      experimentalDecorators: true,
      useDefineForClassFields: true,
      isolatedModules: true,
    },
    reportDiagnostics: false,
  });
  return result.outputText;
}

const SCRIPT_BLOCK = /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi;

function transformSingleFileComponent(content: string): string {
  const withJs = content.replace(/lang=(['"])ts\1/g, 'lang="js"');
  return withJs.replace(SCRIPT_BLOCK, (_match, open: string, body: string, close: string) => {
    const code = transpile(body, "component.ts", false).trim();
    return `${open}\n${code}\n${close}`;
  });
}

function transformAstroComponent(content: string): string {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match || match.index === undefined) return content;
  const code = transpile(match[1] as string, "page.ts", false).trim();
  const replacement = `---\n${code}\n---`;
  return `${content.slice(0, match.index)}${replacement}${content.slice(match.index + match[0].length)}`;
}

function isPackageJson(filePath: string): boolean {
  return filePath === "package.json" || filePath.endsWith("/package.json");
}

function isTsconfig(filePath: string): boolean {
  return /(^|\/)tsconfig(\.[^/]+)?\.json$/.test(filePath);
}

function rewriteSourceReferences(content: string): string {
  return content.replace(/(?<!\.d)\.tsx\b/g, ".jsx").replace(/(?<!\.d)\.ts\b/g, ".js");
}

type PackageJsonShape = {
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
  files?: string[];
};

function transformPackageJson(raw: string): string {
  let pkg: PackageJsonShape;
  try {
    pkg = JSON.parse(raw) as PackageJsonShape;
  } catch {
    return raw;
  }

  const scripts = pkg.scripts;
  if (scripts) {
    if (scripts.dev?.includes("tsx")) scripts.dev = "node --watch src/server.js";
    if (scripts.start === "node dist/server.js") scripts.start = "node src/server.js";
    if (scripts.build) {
      const build = scripts.build.trim();
      if (build === "tsc -p tsconfig.json" || build === "tsc --noEmit") {
        delete scripts.build;
      } else {
        scripts.build = build.replace(/^(tsc|vue-tsc)(\s+--noEmit)?\s*&&\s*/, "");
      }
    }
    delete scripts.typecheck;
    if (scripts.check?.includes("svelte-check") || scripts.check?.includes("vue-tsc")) {
      delete scripts.check;
    }
    if (scripts.verify) {
      scripts.verify = scripts.verify
        .replace(/\s*typecheck\b/, "")
        .replace(/\s+/g, " ")
        .trim();
    }
  }

  if (pkg.devDependencies) {
    delete pkg.devDependencies.typescript;
    delete pkg.devDependencies.tsx;
    delete pkg.devDependencies["vue-tsc"];
    delete pkg.devDependencies["svelte-check"];
  }

  return `${JSON.stringify(pkg, null, 2)}\n`;
}
