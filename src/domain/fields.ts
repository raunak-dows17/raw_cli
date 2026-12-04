export type FieldType =
  | "string"
  | "text"
  | "number"
  | "int"
  | "boolean"
  | "date"
  | "json"
  | "uuid"
  | "email"
  | "enum";

export type FieldSpec = {
  name: string;
  type: FieldType;
  optional: boolean;
  unique: boolean;
  values?: string[];
};

const TYPES: FieldType[] = [
  "string",
  "text",
  "number",
  "int",
  "boolean",
  "date",
  "json",
  "uuid",
  "email",
  "enum",
];

const RESERVED = new Set(["id", "createdAt", "updatedAt"]);

/**
 * Parse `title:string, body:text:optional, status:enum=draft|published`.
 * Every field supports the `optional` and `unique` modifiers.
 */
export function parseFields(input: string | undefined): FieldSpec[] {
  if (!input?.trim()) return [];

  return input
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [head, ...modifiers] = entry.split(":");
      const name = head?.trim() ?? "";
      if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) {
        throw new Error(`Field "${name}" is not a valid identifier`);
      }
      if (RESERVED.has(name)) {
        throw new Error(`Field "${name}" is managed automatically and cannot be declared`);
      }

      let type: FieldType = "string";
      let values: string[] | undefined;
      const flags = new Set<string>();

      for (const raw of modifiers) {
        const modifier = raw.trim();
        if (!modifier) continue;
        if (modifier === "optional" || modifier === "unique") {
          flags.add(modifier);
          continue;
        }
        if (modifier.startsWith("enum=")) {
          type = "enum";
          values = modifier
            .slice("enum=".length)
            .split("|")
            .map((value) => value.trim())
            .filter(Boolean);
          continue;
        }
        if ((TYPES as string[]).includes(modifier)) {
          type = modifier as FieldType;
          continue;
        }
        throw new Error(`Unknown field modifier "${modifier}" on "${name}"`);
      }

      if (type === "enum" && (!values || values.length === 0)) {
        throw new Error(
          `Enum field "${name}" needs values, for example ${name}:enum=draft|published`,
        );
      }

      return {
        name,
        type,
        optional: flags.has("optional"),
        unique: flags.has("unique"),
        ...(values ? { values } : {}),
      };
    });
}

export function tsType(field: FieldSpec): string {
  switch (field.type) {
    case "number":
    case "int":
      return "number";
    case "boolean":
      return "boolean";
    case "json":
      return "Record<string, unknown>";
    case "enum":
      return field.values?.map((value) => JSON.stringify(value)).join(" | ") ?? "string";
    default:
      return "string";
  }
}

export function zodSchema(field: FieldSpec): string {
  let schema: string;
  switch (field.type) {
    case "number":
      schema = "z.number()";
      break;
    case "int":
      schema = "z.number().int()";
      break;
    case "boolean":
      schema = "z.boolean()";
      break;
    case "date":
      schema = "z.string().datetime()";
      break;
    case "json":
      schema = "z.record(z.string(), z.unknown())";
      break;
    case "uuid":
      schema = "z.string().uuid()";
      break;
    case "email":
      schema = "z.string().email()";
      break;
    case "enum":
      schema = `z.enum([${(field.values ?? []).map((value) => JSON.stringify(value)).join(", ")}])`;
      break;
    default:
      schema = field.type === "text" ? "z.string().min(1)" : "z.string().min(1)";
      break;
  }
  return field.optional ? `${schema}.optional()` : schema;
}

export function defaultFieldValue(field: FieldSpec): string {
  switch (field.type) {
    case "number":
    case "int":
      return "0";
    case "boolean":
      return "false";
    case "json":
      return "{}";
    case "enum":
      return JSON.stringify(field.values?.[0] ?? "");
    default:
      return '""';
  }
}
