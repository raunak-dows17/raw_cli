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
export const AUTH_PROVIDERS = ["rawlib", "none"] as const;
export const UI_KITS = ["tailwind", "shadcn", "none"] as const;
export const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn", "bun"] as const;

export const presetSchema = z.enum(PRESETS);
export const stackSchema = z.enum(STACKS);
export const backendStackSchema = z.enum(BACKEND_STACKS);
export const frontendStackSchema = z.enum(FRONTEND_STACKS);
export const databaseSchema = z.enum(DATABASES);
export const authProviderSchema = z.enum(AUTH_PROVIDERS);
export const uiKitSchema = z.enum(UI_KITS);
export const packageManagerSchema = z.enum(PACKAGE_MANAGERS);

export type Preset = z.infer<typeof presetSchema>;
export type Stack = z.infer<typeof stackSchema>;
export type BackendStack = z.infer<typeof backendStackSchema>;
export type FrontendStack = z.infer<typeof frontendStackSchema>;
export type Database = z.infer<typeof databaseSchema>;
export type AuthProvider = z.infer<typeof authProviderSchema>;
export type UiKit = z.infer<typeof uiKitSchema>;
export type PackageManager = z.infer<typeof packageManagerSchema>;

export const blueprintSchema = z.object({
  preset: presetSchema,
  apiStack: backendStackSchema.nullable(),
  webStack: frontendStackSchema.nullable(),
  database: databaseSchema,
  auth: authProviderSchema,
  ui: uiKitSchema,
  language: z.literal("ts").default("ts"),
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
  auth?: AuthProvider;
  ui?: UiKit;
  packageManager?: PackageManager;
};

/**
 * Turn the loose CLI flags into a complete blueprint. Presets decide which
 * targets exist; explicit stacks override the preset defaults.
 */
export function normalizeBlueprint(input: NormalizeInput): Blueprint {
  const packageManager = input.packageManager ?? "npm";
  const database = input.database ?? defaultDatabase(input.preset);
  const auth = input.auth ?? (input.preset === "api" || input.preset === "web" ? "none" : "rawlib");
  const ui = input.ui ?? (input.preset === "web" || input.preset === "saas" ? "tailwind" : "none");

  if (input.preset === "api") {
    const stack =
      input.stack && isBackendStack(input.stack) ? input.stack : (input.apiStack ?? "express");
    return {
      preset: "api",
      apiStack: stack,
      webStack: null,
      database,
      auth,
      ui: "none",
      language: "ts",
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
      auth: "none",
      ui,
      language: "ts",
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
    auth,
    ui,
    language: "ts",
    packageManager,
  };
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
  return `${blueprint.preset} (${targets}) · db:${blueprint.database} · auth:${blueprint.auth}`;
}
