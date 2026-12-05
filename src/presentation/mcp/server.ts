import path from "node:path";
import { createInterface } from "node:readline";
import { planAddCapabilities } from "../../application/add-capability.js";
import { planCreateProject } from "../../application/create-project.js";
import { runDoctor } from "../../application/doctor.js";
import { planGenerateResource } from "../../application/generate-resource.js";
import { inspectProject } from "../../application/inspect.js";
import {
  BACKEND_STACKS,
  DATABASES,
  FRONTEND_STACKS,
  normalizeBlueprint,
  PACKAGE_MANAGERS,
  PRESETS,
} from "../../domain/blueprint.js";
import { CAPABILITIES, resolveCapabilities } from "../../domain/capabilities.js";
import { parseFields } from "../../domain/fields.js";
import type { Plan } from "../../domain/plan.js";
import { applyPlan } from "../../infrastructure/files.js";
import { removeGenerated, updateGenerated } from "../../infrastructure/manifest-store.js";
import { VERSION } from "../../version.js";

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
};

const TOOLS = [
  {
    name: "raw_list_presets",
    description: "List Raw presets and supported stacks.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "raw_list_capabilities",
    description: "List installable capabilities and their dependencies.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "raw_plan_create",
    description: "Plan a new project without writing files.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        preset: { type: "string", enum: PRESETS },
        stack: { type: "string" },
        api: { type: "string", enum: BACKEND_STACKS },
        web: { type: "string", enum: FRONTEND_STACKS },
        db: { type: "string", enum: DATABASES },
        auth: { type: "string", enum: ["rawlib", "none"] },
        ui: { type: "string", enum: ["tailwind", "shadcn", "none"] },
        pm: { type: "string", enum: PACKAGE_MANAGERS },
        capabilities: { type: "array", items: { type: "string" } },
      },
      required: ["name"],
    },
  },
  {
    name: "raw_plan_add",
    description: "Plan capability additions for the current project.",
    inputSchema: {
      type: "object",
      properties: { capabilities: { type: "array", items: { type: "string" } } },
      required: ["capabilities"],
    },
  },
  {
    name: "raw_plan_generate",
    description: "Plan a resource generator run without writing files.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        fields: { type: "string" },
        ui: { type: "boolean" },
        tests: { type: "boolean" },
      },
      required: ["name"],
    },
  },
  {
    name: "raw_apply",
    description: "Apply a plan returned by a raw_plan_* tool.",
    inputSchema: {
      type: "object",
      properties: { plan: { type: "object" } },
      required: ["plan"],
    },
  },
  {
    name: "raw_doctor",
    description: "Run project diagnostics.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "raw_inspect",
    description: "Inspect the project blueprint, routes, and layers.",
    inputSchema: { type: "object", properties: {} },
  },
] as const;

export function startMcpServer(cwd: string): void {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    void handleLine(line, cwd);
  });
}

async function handleLine(line: string, cwd: string): Promise<void> {
  let request: JsonRpcRequest;
  try {
    request = JSON.parse(line) as JsonRpcRequest;
  } catch {
    write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }

  try {
    const result = await dispatch(request, cwd);
    if (request.id !== undefined) {
      write({ jsonrpc: "2.0", id: request.id, result });
    }
  } catch (error) {
    if (request.id !== undefined) {
      write({
        jsonrpc: "2.0",
        id: request.id,
        error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
      });
    }
  }
}

async function dispatch(request: JsonRpcRequest, cwd: string): Promise<unknown> {
  if (request.method === "initialize") {
    return {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "raw", version: VERSION },
    };
  }
  if (request.method === "ping") return {};
  if (request.method === "tools/list") return { tools: TOOLS };
  if (request.method !== "tools/call") {
    throw new Error(`Unknown method ${request.method}`);
  }

  const params = request.params ?? {};
  const name = String(params.name ?? "");
  const args = (params.arguments ?? {}) as Record<string, unknown>;

  switch (name) {
    case "raw_list_presets":
      return textResult({
        presets: PRESETS,
        backend: BACKEND_STACKS,
        frontend: FRONTEND_STACKS,
        databases: DATABASES,
      });
    case "raw_list_capabilities":
      return textResult(
        CAPABILITIES.map((capability) => ({
          id: capability.id,
          description: capability.description,
          requires: capability.requires,
        })),
      );
    case "raw_plan_create": {
      const blueprint = normalizeBlueprint({
        preset: (args.preset as never) ?? "api",
        stack: args.stack as never,
        apiStack: args.api as never,
        webStack: args.web as never,
        database: args.db as never,
        auth: args.auth as never,
        ui: args.ui as never,
        packageManager: args.pm as never,
      });
      const resolved = resolveCapabilities((args.capabilities as string[]) ?? [], blueprint);
      const plan = planCreateProject({
        name: String(args.name),
        directory: path.resolve(cwd, String(args.name)),
        blueprint,
        capabilities: resolved.capabilities,
        version: VERSION,
      });
      return textResult({ plan, warnings: resolved.warnings });
    }
    case "raw_plan_add": {
      const plan = await planAddCapabilities({
        directory: cwd,
        ids: (args.capabilities as string[]) ?? [],
      });
      return textResult(plan);
    }
    case "raw_plan_generate": {
      const plan = await planGenerateResource({
        directory: cwd,
        name: String(args.name),
        fields: parseFields(args.fields as string | undefined),
        withUi: Boolean(args.ui),
        withTests: Boolean(args.tests),
      });
      return textResult(plan);
    }
    case "raw_apply": {
      const plan = args.plan as Plan;
      const result = await applyPlan(plan, { force: true });
      await updateGenerated(plan.root, result.written);
      if (result.deleted.length > 0) await removeGenerated(plan.root, result.deleted);
      return textResult(result);
    }
    case "raw_doctor":
      return textResult(await runDoctor(cwd));
    case "raw_inspect":
      return textResult(await inspectProject(cwd));
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}

function textResult(value: unknown): { content: Array<{ type: "text"; text: string }> } {
  return {
    content: [
      {
        type: "text",
        text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
      },
    ],
  };
}

function write(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}
