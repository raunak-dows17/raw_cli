import { z } from "zod";

export const PRESETS = ["api", "web", "monorepo", "saas", "fullstack"] as const;
export const BACKEND_STACKS = ["express", "fastify", "hono", "nest"] as const;
export const FRONTEND_STACKS = [
  "next",
  "react",
  "vue",
  "nuxt",
  "angular",
  "sveltekit",
  "astro",
] as const;
export const STACKS = [...BACKEND_STACKS, ...FRONTEND_STACKS] as const;
export const DATABASES = ["postgres", "mongo", "sqlite", "none"] as const;
export const ORMS = ["rawlib", "prisma", "drizzle", "none"] as const;
export const LANGUAGES = ["ts", "js"] as const;
export const AUTH_PROVIDERS = ["rawlib", "none"] as const;
export const UI_KITS = ["tailwind", "shadcn", "none"] as const;
export const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn", "bun"] as const;

export const presetSchema = z.enum(PRESETS);
export const stackSchema = z.enum(STACKS);
export const backendStackSchema = z.enum(BACKEND_STACKS);
export const frontendStackSchema = z.enum(FRONTEND_STACKS);
export const databaseSchema = z.enum(DATABASES);
export const ormSchema = z.enum(ORMS);
export const languageSchema = z.enum(LANGUAGES);
export const authProviderSchema = z.enum(AUTH_PROVIDERS);
export const uiKitSchema = z.enum(UI_KITS);
export const packageManagerSchema = z.enum(PACKAGE_MANAGERS);

export type Preset = z.infer<typeof presetSchema>;
export type Stack = z.infer<typeof stackSchema>;
export type BackendStack = z.infer<typeof backendStackSchema>;
export type FrontendStack = z.infer<typeof frontendStackSchema>;
export type Database = z.infer<typeof databaseSchema>;
export type Orm = z.infer<typeof ormSchema>;
export type Language = z.infer<typeof languageSchema>;
export type AuthProvider = z.infer<typeof authProviderSchema>;
export type UiKit = z.infer<typeof uiKitSchema>;
export type PackageManager = z.infer<typeof packageManagerSchema>;

export const blueprintSchema = z.object({
  preset: presetSchema,
  apiStack: backendStackSchema.nullable(),
  webStack: frontendStackSchema.nullable(),
  database: databaseSchema,
  orm: ormSchema.default("rawlib"),
  auth: authProviderSchema,
  ui: uiKitSchema,
  language: languageSchema.default("ts"),
  packageManager: packageManagerSchema,
});

export type Blueprint = z.infer<typeof blueprintSchema>;

export function isBackendStack(stack: string): stack is BackendStack {
  return (BACKEND_STACKS as readonly string[]).includes(stack);
}

export function isFrontendStack(stack: string): stack is FrontendStack {
  return (FRONTEND_STACKS as readonly string[]).includes(stack);
}

export type NormalizeInput = {
  preset: Preset;
  stack?: Stack;
  apiStack?: BackendStack;
  webStack?: FrontendStack;
  database?: Database;
  orm?: Orm;
  auth?: AuthProvider;
  ui?: UiKit;
  language?: Language;
  packageManager?: PackageManager;
};

/**
 * Turn the loose CLI flags into a complete blueprint. Presets decide which
 * targets exist; explicit stacks override the preset defaults.
 */
export function normalizeBlueprint(input: NormalizeInput): Blueprint {
  if (input.language && !(LANGUAGES as readonly string[]).includes(input.language)) {
    throw new Error(`Unknown language "${input.language}". Use ts or js.`);
  }
  const packageManager = input.packageManager ?? "npm";
  const database = input.database ?? defaultDatabase(input.preset);
  const orm = normalizeOrm(input.orm, database);
  const language = input.language ?? "ts";
  const auth = input.auth ?? (input.preset === "api" || input.preset === "web" ? "none" : "rawlib");
  const ui = input.ui ?? (input.preset === "web" || input.preset === "saas" ? "tailwind" : "none");

  if (language === "js" && input.preset !== "web") {
    if (input.stack === "nest" || input.apiStack === "nest") {
      throw new Error(
        "JavaScript output is not supported for the Nest backend yet. Use TypeScript (--language ts) or another backend stack.",
      );
    }
  }
  if (language === "js" && input.preset === "web") {
    const stack =
      input.stack && isFrontendStack(input.stack) ? input.stack : (input.webStack ?? "next");
    if (stack === "angular") {
      throw new Error(
        "JavaScript output is not supported for Angular. Use TypeScript (--language ts).",
      );
    }
  }

  if (input.preset === "api") {
    const stack =
      input.stack && isBackendStack(input.stack) ? input.stack : (input.apiStack ?? "express");
    return {
      preset: "api",
      apiStack: stack,
      webStack: null,
      database,
      orm,
      auth,
      ui: "none",
      language,
      packageManager,
    };
  }

  if (input.preset === "web") {
    const stack =
      input.stack && isFrontendStack(input.stack) ? input.stack : (input.webStack ?? "next");
    return {
      preset: "web",
      apiStack: null,
      webStack: stack,
      database: "none",
      orm: "none",
      auth: "none",
      ui,
      language,
      packageManager,
    };
  }

  const apiStack =
    input.apiStack ??
    (input.stack && isBackendStack(input.stack) ? input.stack : undefined) ??
    "express";
  const webStack =
    input.webStack ??
    (input.stack && isFrontendStack(input.stack) ? input.stack : undefined) ??
    "next";

  return {
    preset: input.preset,
    apiStack,
    webStack,
    database,
    orm,
    auth,
    ui,
    language,
    packageManager,
  };
}

function normalizeOrm(orm: Orm | undefined, database: Database): Orm {
  if (database === "none") return "none";
  const selected = orm ?? "rawlib";
  if (selected === "none") return "rawlib";
  if (selected === "drizzle" && database === "mongo") {
    throw new Error("Drizzle does not support MongoDB. Use --orm rawlib or --orm prisma.");
  }
  return selected;
}

function defaultDatabase(preset: Preset): Database {
  if (preset === "web") return "none";
  return "postgres";
}

export function describeBlueprint(blueprint: Blueprint): string {
  const targets = [
    blueprint.apiStack && `api:${blueprint.apiStack}`,
    blueprint.webStack && `web:${blueprint.webStack}`,
  ]
    .filter(Boolean)
    .join(" + ");
  return `${blueprint.preset} (${targets}) · db:${blueprint.database} · orm:${blueprint.orm} · auth:${blueprint.auth}`;
}
