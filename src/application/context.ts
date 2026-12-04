import path from "node:path";
import fs from "fs-extra";
import { inspectProject } from "./inspect.js";

export type ContextOptions = {
  budget?: number;
  format?: "md" | "json";
};

export async function buildContext(
  directory: string,
  options: ContextOptions = {},
): Promise<string> {
  const inspection = await inspectProject(directory);
  const budget = options.budget ?? 8000;
  const tree = await renderTree(directory, 2);

  const lines = [
    `# Project context: ${inspection.name}`,
    "",
    "## Blueprint",
    "",
    `- Preset: ${(inspection.blueprint as { preset?: string }).preset ?? "unknown"}`,
    `- API: ${(inspection.blueprint as { apiStack?: string | null }).apiStack ?? "none"}`,
    `- Web: ${(inspection.blueprint as { webStack?: string | null }).webStack ?? "none"}`,
    `- Database: ${(inspection.blueprint as { database?: string }).database ?? "none"}`,
    `- Auth: ${(inspection.blueprint as { auth?: string }).auth ?? "none"}`,
    `- Package manager: ${inspection.packageManager}`,
    "",
    "## Capabilities",
    "",
    inspection.capabilities.length > 0
      ? inspection.capabilities.map((id) => `- ${id}`).join("\n")
      : "- none",
    "",
    "## Resources",
    "",
    inspection.resources.length > 0
      ? inspection.resources.map((id) => `- ${id}`).join("\n")
      : "- none",
    "",
    "## Architecture layers",
    "",
    ...Object.entries(inspection.layers).map(
      ([layer, present]) => `- ${layer}: ${present ? "present" : "missing"}`,
    ),
    "",
    "## Routes",
    "",
    inspection.routes.length > 0
      ? inspection.routes
          .map((route) => `- ${route.method} ${route.path} (${route.file})`)
          .join("\n")
      : "- none detected",
    "",
    "## Scripts",
    "",
    ...Object.entries(inspection.scripts).map(([name, command]) => `- \`${name}\`: \`${command}\``),
    "",
    "## Tree",
    "",
    "```text",
    tree,
    "```",
    "",
    "## Invariants",
    "",
    "- Domain code must not import frameworks, databases, or HTTP libraries.",
    "- Application use cases depend on repository ports, never on adapters.",
    "- Infrastructure implements ports and may import RawLib or framework packages.",
    "- Validate at the boundary with Zod; keep domain types plain.",
    "",
  ];

  let output = lines.join("\n");
  const characterBudget = budget * 4;
  if (output.length > characterBudget) {
    output = `${output.slice(0, characterBudget)}\n\n[truncated to ~${budget} tokens]`;
  }

  if (options.format === "json") {
    return JSON.stringify({ inspection, context: output }, null, 2);
  }
  return output;
}

async function renderTree(dir: string, depth: number, prefix = ""): Promise<string> {
  if (depth < 0) return "";
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const visible = entries
    .filter(
      (entry) =>
        !["node_modules", "dist", ".git", ".next", "coverage", ".turbo"].includes(entry.name) &&
        !entry.name.startsWith("."),
    )
    .sort(
      (a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name),
    )
    .slice(0, 40);

  const lines: string[] = [];
  for (const entry of visible) {
    lines.push(`${prefix}${entry.name}${entry.isDirectory() ? "/" : ""}`);
    if (entry.isDirectory()) {
      const nested = await renderTree(path.join(dir, entry.name), depth - 1, `${prefix}  `);
      if (nested) lines.push(nested);
    }
  }
  return lines.join("\n");
}
