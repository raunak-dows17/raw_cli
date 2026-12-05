import type { Blueprint } from "../domain/blueprint.js";
import type { CapabilityId } from "../domain/capabilities.js";
import { toKebab } from "../domain/naming.js";
import type { Plan } from "../domain/plan.js";
import { buildBackend } from "./backend/index.js";
import { ProjectBuilder } from "./builder.js";
import { buildFrontend } from "./frontend/index.js";

export type BuildProjectInput = {
  name: string;
  blueprint: Blueprint;
  capabilities: CapabilityId[];
};

export function buildProject(input: BuildProjectInput): {
  plan: Plan;
  warnings: string[];
} {
  const builder = new ProjectBuilder();
  const warnings: string[] = [];
  const name = toKebab(input.name);
  const multi = input.blueprint.preset !== "api" && input.blueprint.preset !== "web";

  if (multi) {
    buildMultiApp(builder, name, input);
  } else if (input.blueprint.apiStack) {
    const backend = buildBackend({
      name,
      blueprint: input.blueprint,
      capabilities: input.capabilities,
    });
    builder.addBuilder(backend.builder);
    builder.addPackage(sharedTooling());
  } else if (input.blueprint.webStack) {
    const frontend = buildFrontend({
      name,
      blueprint: input.blueprint,
      capabilities: input.capabilities,
    });
    builder.addBuilder(frontend.builder);
    builder.addPackage(sharedTooling());
  } else {
    warnings.push("The blueprint has no API or web stack; nothing was generated");
  }

  builder.addFiles({
    ".editorconfig": editorconfig(),
    ".gitignore": gitignore(),
    ".nvmrc": "22\n",
    "biome.json": biomeConfig(),
    "README.md": multi ? monorepoReadme(name, input) : singleReadme(name, input),
  });

  const packageExtra = input.blueprint.apiStack === "nest" ? { type: "commonjs" } : {};
  return {
    plan: builder.toPlan(".", name, packageExtra, { packageJson: !multi }),
    warnings,
  };
}

function buildMultiApp(builder: ProjectBuilder, name: string, input: BuildProjectInput): void {
  const backend = buildBackend({
    name: `${name}-api`,
    blueprint: input.blueprint,
    capabilities: input.capabilities,
  });
  const frontend = buildFrontend({
    name: `${name}-web`,
    blueprint: input.blueprint,
    capabilities: input.capabilities,
  });

  builder.addBuilder(
    backend.builder,
    "apps/api",
    `${name}-api`,
    input.blueprint.apiStack === "nest" ? { type: "commonjs" } : {},
  );
  builder.addBuilder(frontend.builder, "apps/web", `${name}-web`);
  builder.addFiles({
    "turbo.json": turboConfig(),
    "tsconfig.base.json": baseTsconfig(),
    "packages/contracts/package.json": `${JSON.stringify(
      {
        name: `@${name}/contracts`,
        version: "0.0.0",
        private: true,
        type: "module",
        main: "./src/index.ts",
        types: "./src/index.ts",
        exports: { ".": "./src/index.ts" },
        scripts: { typecheck: "tsc --noEmit" },
      },
      null,
      2,
    )}\n`,
    "packages/contracts/tsconfig.json": `${JSON.stringify(
      {
        extends: "../../tsconfig.base.json",
        compilerOptions: { noEmit: true },
        include: ["src/**/*.ts"],
      },
      null,
      2,
    )}\n`,
    "packages/contracts/src/index.ts": `/**
 * Shared contracts between the API and the web app.
 * Keep this package free of framework and database imports.
 */
export type ApiHealth = {
  ok: boolean;
};

export type Paginated<T> = {
  items: T[];
  total: number;
};
`,
  });

  builder.addPackage({
    devDependencies: {
      "@biomejs/biome": "^2.6.8",
      turbo: "^2.5.0",
      typescript: "^6.0.0",
    },
    scripts: {
      build: "turbo run build",
      dev: "turbo run dev",
      lint: "biome check .",
      test: "turbo run test",
      typecheck: "turbo run typecheck",
      verify: "turbo run typecheck test build",
    },
  });

  builder.addFile(
    "package.json",
    `${JSON.stringify(
      {
        name,
        version: "0.1.0",
        private: true,
        packageManager: packageManagerField(input.blueprint.packageManager),
        workspaces: ["apps/*", "packages/*"],
        scripts: sortRecord({
          build: "turbo run build",
          dev: "turbo run dev",
          lint: "biome check .",
          test: "turbo run test",
          typecheck: "turbo run typecheck",
          verify: "turbo run typecheck test build",
        }),
        devDependencies: sortRecord({
          "@biomejs/biome": "^2.6.8",
          turbo: "^2.5.0",
          typescript: "^6.0.0",
        }),
      },
      null,
      2,
    )}\n`,
  );

  if (input.blueprint.packageManager === "pnpm") {
    builder.addFile("pnpm-workspace.yaml", 'packages:\n  - "apps/*"\n  - "packages/*"\n');
  }
}

function sharedTooling() {
  return {
    devDependencies: { "@biomejs/biome": "^2.6.8" },
    scripts: { lint: "biome check ." },
  };
}

function sortRecord(input: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)));
}

function packageManagerField(manager: string): string {
  switch (manager) {
    case "pnpm":
      return "pnpm@10.0.0";
    case "yarn":
      return "yarn@4.5.0";
    case "bun":
      return "bun@1.2.0";
    default:
      return "npm@10.9.0";
  }
}

function editorconfig(): string {
  return `root = true

[*]
charset = utf-8
end_of_line = lf
indent_style = space
indent_size = 2
insert_final_newline = true
trim_trailing_whitespace = true

[*.md]
trim_trailing_whitespace = false
`;
}

function biomeConfig(): string {
  return `${JSON.stringify(
    {
      formatter: { enabled: false },
      assist: { actions: { source: { organizeImports: "off" } } },
      files: { includes: ["**", "!**/.raw", "!**/dist", "!**/node_modules"] },
    },
    null,
    2,
  )}\n`;
}

function gitignore(): string {
  return `node_modules
dist
build
coverage
.env
.env.local
.DS_Store
*.log
.raw/tmp
.data
.next
.svelte-kit
.astro
.turbo
`;
}

function baseTsconfig(): string {
  return `${JSON.stringify(
    {
      compilerOptions: {
        target: "ES2023",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        lib: ["ES2023"],
        strict: true,
        noUncheckedIndexedAccess: true,
        esModuleInterop: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
        declaration: true,
        sourceMap: true,
      },
    },
    null,
    2,
  )}\n`;
}

function turboConfig(): string {
  return `${JSON.stringify(
    {
      $schema: "https://turbo.build/schema.json",
      tasks: {
        build: { dependsOn: ["^build"], outputs: ["dist/**", ".next/**", "!.next/cache/**"] },
        dev: { cache: false, persistent: true },
        test: { dependsOn: ["^build"], outputs: ["coverage/**"] },
        typecheck: { dependsOn: ["^build"] },
      },
    },
    null,
    2,
  )}\n`;
}

function singleReadme(name: string, input: BuildProjectInput): string {
  return `# ${name}

Generated by [Raw CLI](https://github.com/raunak-dows17/raw_cli) with a clean-architecture layout.

## Blueprint

- Preset: \`${input.blueprint.preset}\`
- API: \`${input.blueprint.apiStack ?? "none"}\`
- Web: \`${input.blueprint.webStack ?? "none"}\`
- Database: \`${input.blueprint.database}\`
- Auth: \`${input.blueprint.auth}\`
- Capabilities: ${input.capabilities.length > 0 ? input.capabilities.map((id) => `\`${id}\``).join(", ") : "none"}

## Commands

\`\`\`bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
\`\`\`

## Project metadata

Raw CLI records the blueprint and generated file hashes in \`.raw/\`. Commit that directory.
Use \`raw doctor\` to check for drift and \`raw add <capability>\` to extend the project.
`;
}

function monorepoReadme(name: string, input: BuildProjectInput): string {
  return `# ${name}

A Turborepo workspace generated by [Raw CLI](https://github.com/raunak-dows17/raw_cli).

## Layout

\`\`\`text
apps/
  api/        ${input.blueprint.apiStack} API with a clean-architecture layout
  web/        ${input.blueprint.webStack} frontend
packages/
  contracts/  Shared types with no framework dependencies
\`\`\`

## Commands

\`\`\`bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
\`\`\`

## Blueprint

- Preset: \`${input.blueprint.preset}\`
- Database: \`${input.blueprint.database}\`
- Auth: \`${input.blueprint.auth}\`
- Capabilities: ${input.capabilities.length > 0 ? input.capabilities.map((id) => `\`${id}\``).join(", ") : "none"}
`;
}
