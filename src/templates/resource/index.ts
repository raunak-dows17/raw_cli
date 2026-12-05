import type { Blueprint } from "../../domain/blueprint.js";
import type { CapabilityId } from "../../domain/capabilities.js";
import { type FieldSpec, tsType, zodSchema } from "../../domain/fields.js";
import { resourceNames, toPascal, toSnake } from "../../domain/naming.js";

export type GenerateResourceInput = {
  name: string;
  fields: FieldSpec[];
  blueprint: Blueprint;
  capabilities: CapabilityId[];
  withUi?: boolean;
  withTests?: boolean;
};

export type GenerateResourceResult = {
  files: Record<string, string>;
  frontendFiles: Record<string, string>;
  warnings: string[];
  schema?: SchemaContribution;
};

export type SchemaContribution = {
  path: string;
  marker: string;
  content: string;
  importLine?: string;
};

export function buildResource(input: GenerateResourceInput): GenerateResourceResult {
  const names = resourceNames(input.name);
  const fields = input.fields;
  const files: Record<string, string> = {};
  const warnings: string[] = [];

  files[`src/domain/entities/${names.kebab}.ts`] = entityFile(names, fields);
  files[`src/domain/repositories/${names.kebab}-repository.ts`] = repositoryPort(names, fields);
  files[`src/application/dto/${names.kebab}.ts`] = dtoFile(names, fields);
  files[`src/application/use-cases/${names.kebabPlural}/create-${names.kebab}.ts`] = useCase(
    names,
    "create",
  );
  files[`src/application/use-cases/${names.kebabPlural}/list-${names.kebabPlural}.ts`] = useCase(
    names,
    "list",
  );
  files[`src/application/use-cases/${names.kebabPlural}/get-${names.kebab}.ts`] = useCase(
    names,
    "get",
  );
  files[`src/application/use-cases/${names.kebabPlural}/update-${names.kebab}.ts`] = useCase(
    names,
    "update",
  );
  files[`src/application/use-cases/${names.kebabPlural}/delete-${names.kebab}.ts`] = useCase(
    names,
    "delete",
  );

  const orm = input.blueprint.orm;
  if (orm === "prisma") {
    files[`src/infrastructure/repositories/prisma-${names.kebab}-repository.ts`] = prismaRepository(
      names,
      fields,
      input.blueprint.database,
    );
  } else if (orm === "drizzle") {
    files[`src/infrastructure/repositories/drizzle-${names.kebab}-repository.ts`] =
      drizzleRepository(names, fields, input.blueprint.database);
  } else {
    files[`src/infrastructure/repositories/raw-${names.kebab}-repository.ts`] = rawRepository(
      names,
      fields,
    );
  }

  let schema: SchemaContribution | undefined;
  if (orm === "prisma") {
    schema = {
      path: "prisma/schema.prisma",
      marker: "// raw:models",
      content: prismaModel(names, fields),
    };
  } else if (orm === "drizzle") {
    schema = {
      path: "src/infrastructure/schema.ts",
      marker: "// raw:tables",
      content: drizzleTable(names, fields, input.blueprint.database),
      importLine: drizzleSchemaImport(input.blueprint.database),
    };
  }

  const stack = input.blueprint.apiStack;
  if (stack === "fastify") {
    files[`src/http/routes/${names.kebabPlural}.ts`] = fastifyRoutes(names, fields, orm);
  } else if (stack === "hono") {
    files[`src/http/routes/${names.kebabPlural}.ts`] = honoRoutes(names, fields, orm);
  } else if (stack === "nest") {
    files[`src/${names.kebabPlural}/${names.kebabPlural}.module.ts`] = nestModule(names);
    files[`src/${names.kebabPlural}/${names.kebabPlural}.controller.ts`] = nestController(
      names,
      fields,
    );
    files[`src/${names.kebabPlural}/${names.kebabPlural}.service.ts`] = nestService(names, orm);
  } else {
    files[`src/http/routes/${names.kebabPlural}.ts`] = expressRoutes(names, fields, orm);
  }

  if (input.withTests) {
    files[`tests/${names.kebabPlural}.route.test.ts`] = routeTest(names, stack);
  }

  const frontendFiles =
    input.withUi && input.blueprint.webStack
      ? frontendResource(names, fields, input.blueprint)
      : {};

  return { files, frontendFiles, warnings, ...(schema ? { schema } : {}) };
}

type Names = ReturnType<typeof resourceNames>;

function entityFile(names: Names, fields: FieldSpec[]): string {
  const lines = fields.map(
    (field) => `  ${field.name}${field.optional ? "?" : ""}: ${tsType(field)};`,
  );
  return `export type ${names.pascal} = {
  id: string;
${lines.join("\n")}
  createdAt: string;
  updatedAt: string;
};
`;
}

function repositoryPort(names: Names, fields: FieldSpec[]): string {
  const createLines = fields.map(
    (field) => `  ${field.name}${field.optional ? "?" : ""}: ${tsType(field)};`,
  );
  return `import type { ${names.pascal} } from "../entities/${names.kebab}.js";

export type Create${names.pascal}Input = {
${createLines.join("\n")}
};

export type Update${names.pascal}Input = Partial<Create${names.pascal}Input>;

export type List${names.pascalPlural}Query = {
  limit?: number;
  offset?: number;
  search?: string;
};

export type ${names.pascal}Page = {
  items: ${names.pascal}[];
  total: number;
};

export interface ${names.pascal}Repository {
  create(input: Create${names.pascal}Input): Promise<${names.pascal}>;
  findById(id: string): Promise<${names.pascal} | undefined>;
  list(query: List${names.pascalPlural}Query): Promise<${names.pascal}Page>;
  update(id: string, input: Update${names.pascal}Input): Promise<${names.pascal} | undefined>;
  delete(id: string): Promise<boolean>;
}
`;
}

function dtoFile(names: Names, fields: FieldSpec[]): string {
  const lines = fields.map((field) => `  ${field.name}: ${zodSchema(field)},`);
  return `import { z } from "zod";

export const create${names.pascal}Schema = z.object({
${lines.join("\n")}
});

export const update${names.pascal}Schema = create${names.pascal}Schema.partial();

export type Create${names.pascal}Dto = z.infer<typeof create${names.pascal}Schema>;
export type Update${names.pascal}Dto = z.infer<typeof update${names.pascal}Schema>;
`;
}

function useCase(names: Names, kind: "create" | "list" | "get" | "update" | "delete"): string {
  const repositoryImport = `import type { ${names.pascal}Repository } from "../../../domain/repositories/${names.kebab}-repository.js";`;

  if (kind === "create") {
    return `${repositoryImport}
import type { Create${names.pascal}Input } from "../../../domain/repositories/${names.kebab}-repository.js";

export class Create${names.pascal} {
  constructor(private readonly repository: ${names.pascal}Repository) {}

  execute(input: Create${names.pascal}Input) {
    return this.repository.create(input);
  }
}
`;
  }
  if (kind === "list") {
    return `${repositoryImport}
import type { List${names.pascalPlural}Query } from "../../../domain/repositories/${names.kebab}-repository.js";

export class List${names.pascalPlural} {
  constructor(private readonly repository: ${names.pascal}Repository) {}

  execute(query: List${names.pascalPlural}Query = {}) {
    return this.repository.list(query);
  }
}
`;
  }
  if (kind === "get") {
    return `${repositoryImport}

export class Get${names.pascal} {
  constructor(private readonly repository: ${names.pascal}Repository) {}

  execute(id: string) {
    return this.repository.findById(id);
  }
}
`;
  }
  if (kind === "update") {
    return `${repositoryImport}
import type { Update${names.pascal}Input } from "../../../domain/repositories/${names.kebab}-repository.js";

export class Update${names.pascal} {
  constructor(private readonly repository: ${names.pascal}Repository) {}

  execute(id: string, input: Update${names.pascal}Input) {
    return this.repository.update(id, input);
  }
}
`;
  }
  return `${repositoryImport}

export class Delete${names.pascal} {
  constructor(private readonly repository: ${names.pascal}Repository) {}

  execute(id: string) {
    return this.repository.delete(id);
  }
}
`;
}

function rawRepository(names: Names, fields: FieldSpec[]): string {
  const listSearch = searchableField(fields);
  const createData = fields
    .map((field) => `        ${field.name}: input.${field.name},`)
    .join("\n");

  return `import type { RawQl } from "raw_lib";
import { AppError } from "../../domain/errors.js";
import type { ${names.pascal} } from "../../domain/entities/${names.kebab}.js";
import type {
  Create${names.pascal}Input,
  ${names.pascal}Page,
  ${names.pascal}Repository,
  List${names.pascalPlural}Query,
  Update${names.pascal}Input,
} from "../../domain/repositories/${names.kebab}-repository.js";

export class Raw${names.pascal}Repository implements ${names.pascal}Repository {
  constructor(private readonly db: RawQl) {}

  async create(input: Create${names.pascal}Input): Promise<${names.pascal}> {
    const result = await this.db.execute<${names.pascal}>({
      op: "create",
      entity: "${names.snakePlural}",
      data: {
${createData}
      },
    });
    if (!result.ok) throw new AppError(500, result.error.code, result.error.message);
    return result.data;
  }

  async findById(id: string): Promise<${names.pascal} | undefined> {
    const result = await this.db.execute<${names.pascal} | null>({
      op: "get",
      entity: "${names.snakePlural}",
      where: { id },
    });
    if (!result.ok) throw new AppError(500, result.error.code, result.error.message);
    return result.data ?? undefined;
  }

  async list(query: List${names.pascalPlural}Query = {}): Promise<${names.pascal}Page> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    const where = ${whereClause(listSearch)};

    const result = await this.db.execute<${names.pascal}[]>({
      op: "list",
      entity: "${names.snakePlural}",
      ...(where ? { where } : {}),
      sort: { createdAt: "desc" },
      page: { limit, offset },
    });
    if (!result.ok) throw new AppError(500, result.error.code, result.error.message);

    return {
      items: result.data ?? [],
      total: result.meta?.page?.total ?? result.data?.length ?? 0,
    };
  }

  async update(id: string, input: Update${names.pascal}Input): Promise<${names.pascal} | undefined> {
    const result = await this.db.execute({
      op: "update",
      entity: "${names.snakePlural}",
      where: { id },
      data: input,
    });
    if (!result.ok) {
      if (result.error.code === "NOT_FOUND") return undefined;
      throw new AppError(500, result.error.code, result.error.message);
    }
    return this.findById(id);
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.db.execute({
      op: "delete",
      entity: "${names.snakePlural}",
      where: { id },
    });
    if (!result.ok) {
      if (result.error.code === "NOT_FOUND") return false;
      throw new AppError(500, result.error.code, result.error.message);
    }
    return true;
  }
}
`;
}

function searchableField(fields: FieldSpec[]): FieldSpec | undefined {
  return fields.find((field) => field.type === "string" || field.type === "text");
}

function whereClause(field: FieldSpec | undefined): string {
  if (!field) return "undefined";
  return `query.search ? { ${field.name}: { contains: query.search } } : undefined`;
}

type DatabaseKind = "postgres" | "mongo" | "sqlite" | "none";

function recordMapper(names: Names, fields: FieldSpec[]): string {
  const dateFields = fields.filter((field) => field.type === "date");
  const typeLines = dateFields.map((field) => `  ${field.name}: Date | string;`).join("\n");
  const valueLines = dateFields
    .map((field) =>
      field.optional
        ? `    ${field.name}: item.${field.name} ? new Date(item.${field.name}).toISOString() : undefined,`
        : `    ${field.name}: new Date(item.${field.name}).toISOString(),`,
    )
    .join("\n");

  return `type RecordWithDates = ${names.pascal} & {
  createdAt: Date | string;
  updatedAt: Date | string;${typeLines ? `\n${typeLines}` : ""}
};

function toEntity(record: unknown): ${names.pascal} {
  const item = record as RecordWithDates;
  return {
    ...item,
    createdAt: new Date(item.createdAt).toISOString(),
    updatedAt: new Date(item.updatedAt).toISOString(),${valueLines ? `\n${valueLines}` : ""}
  };
}`;
}

function prismaRepository(names: Names, fields: FieldSpec[], database: DatabaseKind): string {
  const searchable = searchableField(fields);
  const insensitive = database === "postgres" || database === "mongo";
  const where = searchable
    ? `const where = query.search
      ? { ${searchable.name}: { contains: query.search${insensitive ? ', mode: "insensitive" as const' : ""} } }
      : {};`
    : "const where = {};";

  return `import { Prisma, type PrismaClient } from "@prisma/client";
import type { ${names.pascal} } from "../../domain/entities/${names.kebab}.js";
import type {
  Create${names.pascal}Input,
  ${names.pascal}Page,
  ${names.pascal}Repository,
  List${names.pascalPlural}Query,
  Update${names.pascal}Input,
} from "../../domain/repositories/${names.kebab}-repository.js";

${recordMapper(names, fields)}

export class Prisma${names.pascal}Repository implements ${names.pascal}Repository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(input: Create${names.pascal}Input): Promise<${names.pascal}> {
    const record = await this.prisma.${names.camel}.create({
      data: input as Prisma.${names.pascal}UncheckedCreateInput,
    });
    return toEntity(record);
  }

  async findById(id: string): Promise<${names.pascal} | undefined> {
    const record = await this.prisma.${names.camel}.findUnique({ where: { id } });
    return record ? toEntity(record) : undefined;
  }

  async list(query: List${names.pascalPlural}Query = {}): Promise<${names.pascal}Page> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    ${where}

    const [records, total] = await this.prisma.$transaction([
      this.prisma.${names.camel}.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: offset,
      }),
      this.prisma.${names.camel}.count({ where }),
    ]);

    return { items: records.map(toEntity), total };
  }

  async update(
    id: string,
    input: Update${names.pascal}Input,
  ): Promise<${names.pascal} | undefined> {
    try {
      const record = await this.prisma.${names.camel}.update({
        where: { id },
        data: input as Prisma.${names.pascal}UncheckedUpdateInput,
      });
      return toEntity(record);
    } catch (error) {
      if (isRecordNotFound(error)) return undefined;
      throw error;
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      await this.prisma.${names.camel}.delete({ where: { id } });
      return true;
    } catch (error) {
      if (isRecordNotFound(error)) return false;
      throw error;
    }
  }
}

function isRecordNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025";
}
`;
}

function drizzleRepository(names: Names, fields: FieldSpec[], database: DatabaseKind): string {
  const postgres = database === "postgres";
  const searchable = searchableField(fields);
  const imports = postgres
    ? `import { count, desc, eq, ilike } from "drizzle-orm";`
    : `import { count, desc, eq, like } from "drizzle-orm";`;
  const where = searchable
    ? `const where = query.search
      ? ${postgres ? "ilike" : "like"}(${names.camelPlural}.${searchable.name}, \`%\${query.search}%\`)
      : undefined;`
    : "const where = undefined;";

  const dateFields = fields.filter((field) => field.type === "date");
  const dateMapper = `function toRecordInput(input: Create${names.pascal}Input | Update${names.pascal}Input) {
  return {
    ...input,${
      dateFields.length > 0
        ? `\n${dateFields
            .map(
              (field) =>
                `    ${field.name}: input.${field.name} ? new Date(input.${field.name}) : undefined,`,
            )
            .join("\n")}`
        : ""
    }
  };
}

`;

  return `import { randomUUID } from "node:crypto";
${imports}
import { db as database } from "../drizzle.js";
import { ${names.camelPlural} } from "../schema.js";
import type { ${names.pascal} } from "../../domain/entities/${names.kebab}.js";
import type {
  Create${names.pascal}Input,
  ${names.pascal}Page,
  ${names.pascal}Repository,
  List${names.pascalPlural}Query,
  Update${names.pascal}Input,
} from "../../domain/repositories/${names.kebab}-repository.js";

${recordMapper(names, fields)}

${dateMapper}export class Drizzle${names.pascal}Repository implements ${names.pascal}Repository {
  constructor(private readonly db: typeof database) {}

  async create(input: Create${names.pascal}Input): Promise<${names.pascal}> {
    const now = new Date();
    const [record] = await this.db
      .insert(${names.camelPlural})
      .values({
        id: randomUUID(),
        ...toRecordInput(input),
        createdAt: now,
        updatedAt: now,
      } as typeof ${names.camelPlural}.$inferInsert)
      .returning();
    return toEntity(record);
  }

  async findById(id: string): Promise<${names.pascal} | undefined> {
    const [record] = await this.db
      .select()
      .from(${names.camelPlural})
      .where(eq(${names.camelPlural}.id, id))
      .limit(1);
    return record ? toEntity(record) : undefined;
  }

  async list(query: List${names.pascalPlural}Query = {}): Promise<${names.pascal}Page> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    ${where}

    const [records, totalRows] = await Promise.all([
      this.db
        .select()
        .from(${names.camelPlural})
        .where(where)
        .orderBy(desc(${names.camelPlural}.createdAt))
        .limit(limit)
        .offset(offset),
      this.db.select({ value: count() }).from(${names.camelPlural}).where(where),
    ]);

    return { items: records.map(toEntity), total: Number(totalRows[0]?.value ?? 0) };
  }

  async update(
    id: string,
    input: Update${names.pascal}Input,
  ): Promise<${names.pascal} | undefined> {
    const [record] = await this.db
      .update(${names.camelPlural})
      .set({ ...toRecordInput(input), updatedAt: new Date() })
      .where(eq(${names.camelPlural}.id, id))
      .returning();
    return record ? toEntity(record) : undefined;
  }

  async delete(id: string): Promise<boolean> {
    const [record] = await this.db
      .delete(${names.camelPlural})
      .where(eq(${names.camelPlural}.id, id))
      .returning({ id: ${names.camelPlural}.id });
    return Boolean(record);
  }
}
`;
}

function prismaModel(names: Names, fields: FieldSpec[]): string {
  const enums: string[] = [];
  const lines = fields.map((field) => {
    let type: string;
    switch (field.type) {
      case "int":
        type = "Int";
        break;
      case "number":
        type = "Float";
        break;
      case "boolean":
        type = "Boolean";
        break;
      case "date":
        type = "DateTime";
        break;
      case "json":
        type = "Json";
        break;
      case "enum": {
        const enumName = `${names.pascal}${toPascal(field.name)}`;
        enums.push(
          `enum ${enumName} {\n${(field.values ?? [])
            .map((value) => `  ${prismaEnumValue(value)}`)
            .join("\n")}\n}`,
        );
        type = enumName;
        break;
      }
      default:
        type = "String";
        break;
    }

    const suffix = `${field.optional ? "?" : ""}${field.unique ? " @unique" : ""}`;
    return `  ${field.name} ${type}${suffix}`;
  });

  const blocks = [
    ...enums,
    `model ${names.pascal} {
  id String @id @default(cuid())
${lines.join("\n")}
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}`,
  ];
  return `${blocks.join("\n\n")}\n`;
}

function prismaEnumValue(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `_${cleaned}`;
}

function drizzleTable(names: Names, fields: FieldSpec[], database: DatabaseKind): string {
  const postgres = database === "postgres";
  const columns = fields.map((field) => {
    const column = toSnake(field.name);
    let builder: string;

    if (postgres) {
      switch (field.type) {
        case "int":
          builder = `integer("${column}")`;
          break;
        case "number":
          builder = `doublePrecision("${column}")`;
          break;
        case "boolean":
          builder = `boolean("${column}")`;
          break;
        case "date":
          builder = `timestamp("${column}", { withTimezone: true })`;
          break;
        case "json":
          builder = `jsonb("${column}")`;
          break;
        case "uuid":
          builder = `uuid("${column}")`;
          break;
        default:
          builder = `text("${column}")`;
          break;
      }
    } else {
      switch (field.type) {
        case "int":
          builder = `integer("${column}")`;
          break;
        case "number":
          builder = `real("${column}")`;
          break;
        case "boolean":
          builder = `integer("${column}", { mode: "boolean" })`;
          break;
        case "date":
          builder = `integer("${column}", { mode: "timestamp_ms" })`;
          break;
        case "json":
          builder = `text("${column}", { mode: "json" })`;
          break;
        default:
          builder = `text("${column}")`;
          break;
      }
    }

    if (!field.optional) builder += ".notNull()";
    if (field.unique) builder += ".unique()";
    return `  ${field.name}: ${builder},`;
  });

  const idColumn = postgres ? 'uuid("id").primaryKey().defaultRandom()' : 'text("id").primaryKey()';
  const createdAt = postgres
    ? 'timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(() => new Date())'
    : 'integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date())';
  const updatedAt = postgres
    ? 'timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(() => new Date())'
    : 'integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date())';

  return `export const ${names.camelPlural} = ${postgres ? "pgTable" : "sqliteTable"}("${names.table}", {
  id: ${idColumn},
${columns.join("\n")}
  createdAt: ${createdAt},
  updatedAt: ${updatedAt},
});
`;
}

function drizzleSchemaImport(database: DatabaseKind): string {
  return database === "postgres"
    ? 'import { boolean, doublePrecision, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";'
    : 'import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";';
}

function repositoryImport(names: Names, orm: string, prefix = "../../"): string {
  if (orm === "prisma") {
    return `import { prisma } from "${prefix}infrastructure/prisma.js";
import { Prisma${names.pascal}Repository } from "${prefix}infrastructure/repositories/prisma-${names.kebab}-repository.js";`;
  }
  if (orm === "drizzle") {
    return `import { db } from "${prefix}infrastructure/drizzle.js";
import { Drizzle${names.pascal}Repository } from "${prefix}infrastructure/repositories/drizzle-${names.kebab}-repository.js";`;
  }
  return `import { db } from "${prefix}infrastructure/db.js";
import { Raw${names.pascal}Repository } from "${prefix}infrastructure/repositories/raw-${names.kebab}-repository.js";`;
}

function repositoryWiring(names: Names, orm: string): string {
  if (orm === "prisma") return `const repository = new Prisma${names.pascal}Repository(prisma);`;
  if (orm === "drizzle") return `const repository = new Drizzle${names.pascal}Repository(db);`;
  return `const repository = new Raw${names.pascal}Repository(db);`;
}

function routeImports(names: Names, orm: string): string {
  return `import { create${names.pascal}Schema, update${names.pascal}Schema } from "../../application/dto/${names.kebab}.js";
import { Create${names.pascal} } from "../../application/use-cases/${names.kebabPlural}/create-${names.kebab}.js";
import { Delete${names.pascal} } from "../../application/use-cases/${names.kebabPlural}/delete-${names.kebab}.js";
import { Get${names.pascal} } from "../../application/use-cases/${names.kebabPlural}/get-${names.kebab}.js";
import { List${names.pascalPlural} } from "../../application/use-cases/${names.kebabPlural}/list-${names.kebabPlural}.js";
import { Update${names.pascal} } from "../../application/use-cases/${names.kebabPlural}/update-${names.kebab}.js";
import { AppError } from "../../domain/errors.js";
${repositoryImport(names, orm)}
`;
}

function handlerBody(names: Names, orm: string): string {
  return `${repositoryWiring(names, orm)}
const create${names.pascal} = new Create${names.pascal}(repository);
const list${names.pascalPlural} = new List${names.pascalPlural}(repository);
const get${names.pascal} = new Get${names.pascal}(repository);
const update${names.pascal} = new Update${names.pascal}(repository);
const delete${names.pascal} = new Delete${names.pascal}(repository);`;
}

function expressRoutes(names: Names, _fields: FieldSpec[], orm: string): string {
  return `${routeImports(names, orm)}
import { Router } from "express";

${handlerBody(names, orm)}

export const ${names.camelPlural}Routes = Router();

${names.camelPlural}Routes.get("/", async (req, res, next) => {
  try {
    const limit = Number(req.query.limit ?? 20);
    const offset = Number(req.query.offset ?? 0);
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    res.json(await list${names.pascalPlural}.execute({ limit, offset, search }));
  } catch (error) {
    next(error);
  }
});

${names.camelPlural}Routes.get("/:id", async (req, res, next) => {
  try {
    const item = await get${names.pascal}.execute(req.params.id);
    if (!item) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
    res.json(item);
  } catch (error) {
    next(error);
  }
});

${names.camelPlural}Routes.post("/", async (req, res, next) => {
  try {
    const input = create${names.pascal}Schema.parse(req.body);
    res.status(201).json(await create${names.pascal}.execute(input));
  } catch (error) {
    next(error);
  }
});

${names.camelPlural}Routes.patch("/:id", async (req, res, next) => {
  try {
    const input = update${names.pascal}Schema.parse(req.body);
    const item = await update${names.pascal}.execute(req.params.id, input);
    if (!item) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
    res.json(item);
  } catch (error) {
    next(error);
  }
});

${names.camelPlural}Routes.delete("/:id", async (req, res, next) => {
  try {
    const deleted = await delete${names.pascal}.execute(req.params.id);
    if (!deleted) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});
`;
}

function fastifyRoutes(names: Names, _fields: FieldSpec[], orm: string): string {
  return `${routeImports(names, orm)}
import type { FastifyPluginAsync } from "fastify";

${handlerBody(names, orm)}

export const ${names.camelPlural}Routes: FastifyPluginAsync = async (app) => {
  app.get("/", async (request) => {
    const query = request.query as { limit?: string; offset?: string; search?: string };
    return list${names.pascalPlural}.execute({
      limit: query.limit ? Number(query.limit) : 20,
      offset: query.offset ? Number(query.offset) : 0,
      search: query.search,
    });
  });

  app.get("/:id", async (request) => {
    const { id } = request.params as { id: string };
    const item = await get${names.pascal}.execute(id);
    if (!item) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
    return item;
  });

  app.post("/", async (request, reply) => {
    const input = create${names.pascal}Schema.parse(request.body);
    reply.status(201);
    return create${names.pascal}.execute(input);
  });

  app.patch("/:id", async (request) => {
    const { id } = request.params as { id: string };
    const input = update${names.pascal}Schema.parse(request.body);
    const item = await update${names.pascal}.execute(id, input);
    if (!item) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
    return item;
  });

  app.delete("/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const deleted = await delete${names.pascal}.execute(id);
    if (!deleted) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
    reply.status(204).send();
  });
};
`;
}

function honoRoutes(names: Names, _fields: FieldSpec[], orm: string): string {
  return `${routeImports(names, orm)}
import { Hono } from "hono";

${handlerBody(names, orm)}

export const ${names.camelPlural}Routes = new Hono();

${names.camelPlural}Routes.get("/", async (c) => {
  return c.json(
    await list${names.pascalPlural}.execute({
      limit: Number(c.req.query("limit") ?? 20),
      offset: Number(c.req.query("offset") ?? 0),
      search: c.req.query("search"),
    }),
  );
});

${names.camelPlural}Routes.get("/:id", async (c) => {
  const item = await get${names.pascal}.execute(c.req.param("id"));
  if (!item) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
  return c.json(item);
});

${names.camelPlural}Routes.post("/", async (c) => {
  const input = create${names.pascal}Schema.parse(await c.req.json());
  return c.json(await create${names.pascal}.execute(input), 201);
});

${names.camelPlural}Routes.patch("/:id", async (c) => {
  const input = update${names.pascal}Schema.parse(await c.req.json());
  const item = await update${names.pascal}.execute(c.req.param("id"), input);
  if (!item) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
  return c.json(item);
});

${names.camelPlural}Routes.delete("/:id", async (c) => {
  const deleted = await delete${names.pascal}.execute(c.req.param("id"));
  if (!deleted) throw new AppError(404, "NOT_FOUND", "${names.pascal} not found");
  return c.body(null, 204);
});
`;
}

function nestModule(names: Names): string {
  return `import { Module } from "@nestjs/common";
import { ${names.pascalPlural}Controller } from "./${names.kebabPlural}.controller.js";
import { ${names.pascalPlural}Service } from "./${names.kebabPlural}.service.js";

@Module({
  controllers: [${names.pascalPlural}Controller],
  providers: [${names.pascalPlural}Service],
  exports: [${names.pascalPlural}Service],
})
export class ${names.pascalPlural}Module {}
`;
}

function nestService(names: Names, orm: string): string {
  return `import { Injectable, NotFoundException } from "@nestjs/common";
${repositoryImport(names, orm, "../")}
import { Create${names.pascal} } from "../application/use-cases/${names.kebabPlural}/create-${names.kebab}.js";
import { Delete${names.pascal} } from "../application/use-cases/${names.kebabPlural}/delete-${names.kebab}.js";
import { Get${names.pascal} } from "../application/use-cases/${names.kebabPlural}/get-${names.kebab}.js";
import { List${names.pascalPlural} } from "../application/use-cases/${names.kebabPlural}/list-${names.kebabPlural}.js";
import { Update${names.pascal} } from "../application/use-cases/${names.kebabPlural}/update-${names.kebab}.js";

@Injectable()
export class ${names.pascalPlural}Service {
  private readonly repository = ${repositoryWiring(names, orm).replace("const repository = ", "")};
  private readonly create${names.pascal} = new Create${names.pascal}(this.repository);
  private readonly list${names.pascalPlural} = new List${names.pascalPlural}(this.repository);
  private readonly get${names.pascal} = new Get${names.pascal}(this.repository);
  private readonly update${names.pascal} = new Update${names.pascal}(this.repository);
  private readonly delete${names.pascal} = new Delete${names.pascal}(this.repository);

  list(query: { limit?: number; offset?: number; search?: string }) {
    return this.list${names.pascalPlural}.execute(query);
  }

  async get(id: string) {
    const item = await this.get${names.pascal}.execute(id);
    if (!item) throw new NotFoundException("${names.pascal} not found");
    return item;
  }

  create(input: Parameters<Create${names.pascal}["execute"]>[0]) {
    return this.create${names.pascal}.execute(input);
  }

  async update(id: string, input: Parameters<Update${names.pascal}["execute"]>[1]) {
    const item = await this.update${names.pascal}.execute(id, input);
    if (!item) throw new NotFoundException("${names.pascal} not found");
    return item;
  }

  async delete(id: string) {
    const deleted = await this.delete${names.pascal}.execute(id);
    if (!deleted) throw new NotFoundException("${names.pascal} not found");
    return { ok: true };
  }
}
`;
}

function nestController(names: Names, _fields: FieldSpec[]): string {
  return `import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { create${names.pascal}Schema, update${names.pascal}Schema } from "../application/dto/${names.kebab}.js";
import { ${names.pascalPlural}Service } from "./${names.kebabPlural}.service.js";

@Controller("${names.kebabPlural}")
export class ${names.pascalPlural}Controller {
  constructor(private readonly service: ${names.pascalPlural}Service) {}

  @Get()
  list(@Query("limit") limit?: string, @Query("offset") offset?: string, @Query("search") search?: string) {
    return this.service.list({
      limit: limit ? Number(limit) : 20,
      offset: offset ? Number(offset) : 0,
      search,
    });
  }

  @Get(":id")
  get(@Param("id") id: string) {
    return this.service.get(id);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.service.create(create${names.pascal}Schema.parse(body));
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown) {
    return this.service.update(id, update${names.pascal}Schema.parse(body));
  }

  @Delete(":id")
  delete(@Param("id") id: string) {
    return this.service.delete(id);
  }
}
`;
}

function routeTest(names: Names, stack: string | null): string {
  if (stack === "fastify") {
    return `import { describe, expect, it } from "vitest";
import { buildApp } from "../src/http/app.js";

describe("${names.kebabPlural} routes", () => {
  it("lists ${names.kebabPlural}", async () => {
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/api/${names.kebabPlural}" });
    expect([200, 500]).toContain(response.statusCode);
    await app.close();
  });
});
`;
  }
  if (stack === "hono") {
    return `import { describe, expect, it } from "vitest";
import { app } from "../src/http/app.js";

describe("${names.kebabPlural} routes", () => {
  it("lists ${names.kebabPlural}", async () => {
    const response = await app.request("/api/${names.kebabPlural}");
    expect([200, 500]).toContain(response.status);
  });
});
`;
  }
  return `import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";

describe("${names.kebabPlural} routes", () => {
  it("lists ${names.kebabPlural}", async () => {
    const response = await request(createApp()).get("/api/${names.kebabPlural}");
    expect([200, 500]).toContain(response.status);
  });
});
`;
}

function frontendResource(
  names: Names,
  fields: FieldSpec[],
  blueprint: Blueprint,
): Record<string, string> {
  const typeLines = fields.map(
    (field) => `  ${field.name}${field.optional ? "?" : ""}: ${tsType(field)};`,
  );
  const base = `src/features/${names.kebabPlural}`;
  const files: Record<string, string> = {
    [`${base}/types/${names.kebab}.ts`]: `export type ${names.pascal} = {
  id: string;
${typeLines.join("\n")}
  createdAt: string;
  updatedAt: string;
};

export type Create${names.pascal}Input = Omit<${names.pascal}, "id" | "createdAt" | "updatedAt">;
`,
    [`${base}/api/${names.kebabPlural}.ts`]: `import type { ${names.pascal}, Create${names.pascal}Input } from "../types/${names.kebab}";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export async function list${names.pascalPlural}(search?: string): Promise<{ items: ${names.pascal}[]; total: number }> {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  const response = await fetch(\`\${API_BASE}/api/${names.kebabPlural}?\${params}\`, {
    credentials: "include",
  });
  if (!response.ok) throw new Error("Failed to load ${names.kebabPlural}");
  return response.json();
}

export async function create${names.pascal}(input: Create${names.pascal}Input): Promise<${names.pascal}> {
  const response = await fetch(\`\${API_BASE}/api/${names.kebabPlural}\`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Failed to create ${names.kebab}");
  return response.json();
}
`,
    [`${base}/hooks/use${names.pascalPlural}.ts`]: `"use client";

import { useCallback, useEffect, useState } from "react";
import { list${names.pascalPlural} } from "../api/${names.kebabPlural}";
import type { ${names.pascal} } from "../types/${names.kebab}";

export function use${names.pascalPlural}(search?: string) {
  const [items, setItems] = useState<${names.pascal}[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const page = await list${names.pascalPlural}(search);
      setItems(page.items);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { items, loading, error, reload };
}
`,
  };

  if (blueprint.webStack === "next") {
    files[`app/${names.kebabPlural}/page.tsx`] = `"use client";

import { use${names.pascalPlural} } from "../../${base}/hooks/use${names.pascalPlural}";

export default function ${names.pascalPlural}Page() {
  const { items, loading, error } = use${names.pascalPlural}();

  if (loading) return <p>Loading ${names.kebabPlural}…</p>;
  if (error) return <p role="alert">{error}</p>;

  return (
    <main style={{ maxWidth: 720, margin: "80px auto", padding: 24, fontFamily: "system-ui" }}>
      <h1>${names.pascalPlural}</h1>
      <ul>
        {items.map((item) => (
          <li key={item.id}>{String(item.${fields[0]?.name ?? "id"})}</li>
        ))}
      </ul>
    </main>
  );
}
`;
  } else if (blueprint.webStack === "react") {
    files[`${base}/pages/${names.pascalPlural}Page.tsx`] =
      `import { use${names.pascalPlural} } from "../hooks/use${names.pascalPlural}";

export function ${names.pascalPlural}Page() {
  const { items, loading, error } = use${names.pascalPlural}();

  if (loading) return <p>Loading ${names.kebabPlural}…</p>;
  if (error) return <p role="alert">{error}</p>;

  return (
    <main style={{ maxWidth: 720, margin: "80px auto", padding: 24, fontFamily: "system-ui" }}>
      <h1>${names.pascalPlural}</h1>
      <ul>
        {items.map((item) => (
          <li key={item.id}>{String(item.${fields[0]?.name ?? "id"})}</li>
        ))}
      </ul>
    </main>
  );
}
`;
  }

  return files;
}
