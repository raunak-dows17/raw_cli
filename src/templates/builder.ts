import type { Plan } from "../domain/plan.js";

export type PackageFragment = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
};

export type BuiltProject = {
  files: Map<string, string>;
  dependencies: Map<string, string>;
  devDependencies: Map<string, string>;
  scripts: Map<string, string>;
};

export class ProjectBuilder {
  readonly files = new Map<string, string>();
  readonly dependencies = new Map<string, string>();
  readonly devDependencies = new Map<string, string>();
  readonly scripts = new Map<string, string>();

  addFile(filePath: string, content: string): this {
    this.files.set(filePath, content.endsWith("\n") ? content : `${content}\n`);
    return this;
  }

  addFiles(files: Record<string, string>): this {
    for (const [filePath, content] of Object.entries(files)) this.addFile(filePath, content);
    return this;
  }

  addPackage(fragment: PackageFragment): this {
    for (const [name, version] of Object.entries(fragment.dependencies ?? {})) {
      this.dependencies.set(name, version);
    }
    for (const [name, version] of Object.entries(fragment.devDependencies ?? {})) {
      this.devDependencies.set(name, version);
    }
    for (const [name, command] of Object.entries(fragment.scripts ?? {})) {
      this.scripts.set(name, command);
    }
    return this;
  }

  /** Merge another builder's files and packages, optionally under a directory. */
  addBuilder(
    builder: ProjectBuilder,
    prefix = "",
    packageName?: string,
    packageExtra: Record<string, unknown> = {},
  ): this {
    const base = prefix.replace(/^\/+|\/+$/g, "");
    for (const [filePath, content] of builder.files) {
      this.addFile(base ? `${base}/${filePath}` : filePath, content);
    }
    if (packageName) {
      this.addFile(
        base ? `${base}/package.json` : "package.json",
        `${JSON.stringify(builder.packageJson(packageName, packageExtra), null, 2)}\n`,
      );
    }
    for (const [name, version] of builder.dependencies) this.dependencies.set(name, version);
    for (const [name, version] of builder.devDependencies) this.devDependencies.set(name, version);
    for (const [name, command] of builder.scripts) this.scripts.set(name, command);
    return this;
  }

  packageJson(name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      name,
      version: "0.1.0",
      private: true,
      type: "module",
      scripts: sortRecord(Object.fromEntries(this.scripts)),
      dependencies: sortRecord(Object.fromEntries(this.dependencies)),
      devDependencies: sortRecord(Object.fromEntries(this.devDependencies)),
      ...extra,
    };
  }

  toFiles(
    name: string,
    extra: Record<string, unknown> = {},
    options: { packageJson?: boolean } = {},
  ): Record<string, string> {
    const files: Record<string, string> = Object.fromEntries(this.files);
    if (options.packageJson !== false) {
      files["package.json"] = `${JSON.stringify(this.packageJson(name, extra), null, 2)}\n`;
    }
    return files;
  }

  toPlan(
    root: string,
    name: string,
    extra: Record<string, unknown> = {},
    options: { packageJson?: boolean } = {},
  ): Plan {
    const files = Object.entries(this.toFiles(name, extra, options)).map(([filePath, content]) => ({
      path: filePath,
      action: "create" as const,
      content,
    }));
    return { root, files, commands: [], warnings: [] };
  }
}

function sortRecord(input: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)));
}

export function mergeFragments(...fragments: PackageFragment[]): PackageFragment {
  const result: PackageFragment = { dependencies: {}, devDependencies: {}, scripts: {} };
  for (const fragment of fragments) {
    result.dependencies = { ...result.dependencies, ...fragment.dependencies };
    result.devDependencies = { ...result.devDependencies, ...fragment.devDependencies };
    result.scripts = { ...result.scripts, ...fragment.scripts };
  }
  return result;
}
