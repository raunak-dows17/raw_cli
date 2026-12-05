import type { Blueprint } from "./blueprint.js";

export type CapabilityId =
  | "rawlib"
  | "prisma"
  | "drizzle"
  | "auth"
  | "rawly"
  | "uploads"
  | "docker"
  | "ci"
  | "tests";

export type Capability = {
  id: CapabilityId;
  description: string;
  requires: CapabilityId[];
  defaultFor: (blueprint: Blueprint) => boolean;
};

export const CAPABILITIES: Capability[] = [
  {
    id: "rawlib",
    description: "RawLib data layer with the selected database adapter",
    requires: [],
    defaultFor: (blueprint) => blueprint.database !== "none" && blueprint.orm === "rawlib",
  },
  {
    id: "prisma",
    description: "Prisma schema, client, and database scripts",
    requires: [],
    defaultFor: (blueprint) => blueprint.database !== "none" && blueprint.orm === "prisma",
  },
  {
    id: "drizzle",
    description: "Drizzle schema, client, and migration scripts",
    requires: [],
    defaultFor: (blueprint) => blueprint.database !== "none" && blueprint.orm === "drizzle",
  },
  {
    id: "auth",
    description: "RawLib Auth with password login, refresh rotation, and sessions",
    requires: ["rawlib"],
    defaultFor: (blueprint) => blueprint.auth === "rawlib",
  },
  {
    id: "rawly",
    description: "Rawly intent transport at POST /api/rawly",
    requires: ["rawlib", "auth"],
    defaultFor: (blueprint) => blueprint.auth === "rawlib",
  },
  {
    id: "uploads",
    description: "Authenticated local file uploads with multer",
    requires: ["auth"],
    defaultFor: () => false,
  },
  {
    id: "docker",
    description: "Dockerfile, .dockerignore, and compose service",
    requires: [],
    defaultFor: () => false,
  },
  {
    id: "ci",
    description: "GitHub Actions CI for lint, typecheck, test, and build",
    requires: [],
    defaultFor: () => false,
  },
  {
    id: "tests",
    description: "Vitest test setup and a health smoke test",
    requires: [],
    defaultFor: () => true,
  },
];

export function capabilityById(id: string): Capability | undefined {
  return CAPABILITIES.find((capability) => capability.id === id);
}

export function defaultCapabilities(blueprint: Blueprint): CapabilityId[] {
  return CAPABILITIES.filter((capability) => capability.defaultFor(blueprint)).map(
    (capability) => capability.id,
  );
}

export function resolveCapabilities(
  requested: string[],
  blueprint: Blueprint,
): { capabilities: CapabilityId[]; warnings: string[] } {
  const selected = new Set<CapabilityId>(defaultCapabilities(blueprint));
  const warnings: string[] = [];

  for (const raw of requested) {
    const id = raw.trim();
    if (!id) continue;
    const capability = capabilityById(id);
    if (!capability) {
      warnings.push(`Unknown capability "${id}" was ignored`);
      continue;
    }
    selected.add(capability.id);
  }

  // Dependencies are pulled in automatically.
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...selected]) {
      const capability = capabilityById(id);
      if (!capability) continue;
      for (const dependency of capability.requires) {
        if (!selected.has(dependency)) {
          selected.add(dependency);
          changed = true;
        }
      }
    }
  }

  if (blueprint.database === "none") {
    const removed = ["rawlib", "prisma", "drizzle", "auth", "rawly", "uploads"].filter((id) =>
      selected.has(id as CapabilityId),
    );
    if (removed.length > 0) {
      warnings.push(
        `Database-backed capabilities were skipped because the blueprint has no database: ${removed.join(", ")}`,
      );
    }
    for (const id of removed) selected.delete(id as CapabilityId);
  }

  return { capabilities: [...selected].sort(), warnings };
}
