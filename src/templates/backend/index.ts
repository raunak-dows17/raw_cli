import type { Blueprint } from "../../domain/blueprint.js";
import type { CapabilityId } from "../../domain/capabilities.js";
import { ProjectBuilder } from "../builder.js";
import { databaseFiles, databasePackage } from "../database/index.js";
import {
  addCommonBackendPackage,
  type BackendContext,
  backendContext,
  commonBackendFiles,
} from "./common.js";
import { addExpressBackend } from "./express.js";
import { addFastifyBackend } from "./fastify.js";
import { addHonoBackend } from "./hono.js";
import { addNestBackend } from "./nest.js";

export type BackendTemplateInput = {
  name: string;
  blueprint: Blueprint;
  capabilities: CapabilityId[];
};

export function buildBackend(input: BackendTemplateInput): {
  builder: ProjectBuilder;
  context: BackendContext;
  packageExtra: Record<string, unknown>;
} {
  const context = backendContext(input);
  const builder = new ProjectBuilder();

  builder.addFiles(commonBackendFiles(context));
  addCommonBackendPackage(builder, context);

  if (context.prisma || context.drizzle) {
    builder.addFiles(databaseFiles({ name: input.name, blueprint: input.blueprint }));
    builder.addPackage(databasePackage({ name: input.name, blueprint: input.blueprint }));
  }

  switch (input.blueprint.apiStack) {
    case "fastify":
      addFastifyBackend(builder, context);
      break;
    case "hono":
      addHonoBackend(builder, context);
      break;
    case "nest":
      addNestBackend(builder, context);
      break;
    default:
      addExpressBackend(builder, context);
      break;
  }

  return {
    builder,
    context,
    packageExtra: input.blueprint.apiStack === "nest" ? { type: "commonjs" } : {},
  };
}
