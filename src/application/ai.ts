import type { FieldSpec } from "../domain/fields.js";

export type AiIntent =
  | { kind: "add"; ids: string[]; reason: string }
  | { kind: "resource"; name: string; fields: FieldSpec[]; reason: string }
  | { kind: "explain"; reason: string }
  | { kind: "unknown"; reason: string };

const CAPABILITY_WORDS: Record<string, string> = {
  auth: "auth",
  authentication: "auth",
  login: "auth",
  rawly: "rawly",
  intents: "rawly",
  uploads: "uploads",
  upload: "uploads",
  files: "uploads",
  docker: "docker",
  container: "docker",
  ci: "ci",
  github: "ci",
  tests: "tests",
  testing: "tests",
  vitest: "tests",
  rawlib: "rawlib",
  database: "rawlib",
};

/**
 * Deterministic intent parser for `raw ai`. It handles the common project
 * requests without a network call; anything else is reported as unsupported
 * instead of guessing.
 */
export function parseAiRequest(request: string): AiIntent {
  const text = request.toLowerCase().trim();

  if (/^(why|explain|how)\b/.test(text)) {
    return { kind: "explain", reason: "Explain the current architecture and diagnostics" };
  }

  const addMatch = text.match(/\badd\s+(?:an?\s+)?(.+)/);
  if (addMatch) {
    const rest = addMatch[1] ?? "";

    const resourceTo = rest.match(/^([a-z][a-z0-9_-]*)\s+(?:to|for|on)\s+([a-z][a-z0-9_-]*)/);
    if (resourceTo) {
      const name = resourceTo[1] as string;
      const target = resourceTo[2] as string;
      return {
        kind: "resource",
        name,
        fields: defaultFields(target),
        reason: `Add ${name} records linked to ${target}`,
      };
    }

    const resource = rest.match(
      /^(?:an?\s+)?([a-z][a-z0-9_-]*)\s+(?:resource|entity|model|crud)\b/,
    );
    if (resource) {
      return {
        kind: "resource",
        name: resource[1] as string,
        fields: defaultFields(),
        reason: `Scaffold a ${resource[1]} resource`,
      };
    }

    const ids = new Set<string>();
    for (const [word, capability] of Object.entries(CAPABILITY_WORDS)) {
      if (new RegExp(`\\b${word}\\b`).test(rest)) ids.add(capability);
    }
    if (ids.size > 0) {
      return {
        kind: "add",
        ids: [...ids],
        reason: `Add capabilities: ${[...ids].join(", ")}`,
      };
    }
  }

  const createMatch = text.match(/\b(?:create|generate|scaffold)\s+(?:an?\s+)?([a-z][a-z0-9_-]*)/);
  if (createMatch) {
    return {
      kind: "resource",
      name: createMatch[1] as string,
      fields: defaultFields(),
      reason: `Scaffold a ${createMatch[1]} resource`,
    };
  }

  return {
    kind: "unknown",
    reason:
      "This request needs an LLM provider. Use `raw add`, `raw g resource`, or configure a provider for free-form requests.",
  };
}

function defaultFields(target?: string): FieldSpec[] {
  const fields: FieldSpec[] = [{ name: "body", type: "text", optional: false, unique: false }];
  if (target) {
    fields.push({ name: `${target}Id`, type: "string", optional: false, unique: false });
  }
  return fields;
}

type AiEnvironment = {
  RAW_AI_API_KEY?: string;
  RAW_AI_BASE_URL?: string;
  RAW_AI_MODEL?: string;
  OPENAI_API_KEY?: string;
};

/**
 * Try the deterministic parser first. If it cannot understand the request and
 * an OpenAI-compatible provider is configured, ask the model for a strict JSON
 * intent. Without a key this behaves exactly like `parseAiRequest`.
 */
export async function parseAiRequestSmart(
  request: string,
  env: AiEnvironment = process.env as AiEnvironment,
): Promise<AiIntent> {
  const local = parseAiRequest(request);
  if (local.kind !== "unknown") return local;

  const apiKey = env.RAW_AI_API_KEY ?? env.OPENAI_API_KEY;
  if (!apiKey) return local;

  const baseUrl = (env.RAW_AI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = env.RAW_AI_MODEL ?? "gpt-4o-mini";

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: PROVIDER_SYSTEM_PROMPT,
          },
          { role: "user", content: request },
        ],
      }),
    });

    if (!response.ok) {
      return {
        kind: "unknown",
        reason: `${local.reason} (provider returned HTTP ${response.status})`,
      };
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) return local;
    return validateIntent(JSON.parse(content)) ?? local;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "unknown", reason: `${local.reason} (provider error: ${message})` };
  }
}

const PROVIDER_SYSTEM_PROMPT = `You convert requests for the Raw CLI into JSON. Reply with one of:
{"kind":"add","ids":["auth"],"reason":"..."} where ids use auth, rawly, uploads, docker, ci, tests, rawlib, prisma, drizzle.
{"kind":"resource","name":"post","fields":[{"name":"title","type":"string","optional":false,"unique":false}],"reason":"..."}
Allowed field types: string, text, number, int, boolean, date, json, uuid, email, enum. Enum fields need "values".
{"kind":"explain","reason":"..."}
{"kind":"unknown","reason":"..."}
Return only JSON.`;

function validateIntent(value: unknown): AiIntent | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const kind = record.kind;
  const reason = typeof record.reason === "string" ? record.reason : "Provider plan";

  if (kind === "add") {
    const ids = Array.isArray(record.ids)
      ? record.ids.filter((id): id is string => typeof id === "string")
      : [];
    return ids.length > 0 ? { kind: "add", ids, reason } : undefined;
  }

  if (kind === "resource") {
    if (typeof record.name !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(record.name)) {
      return undefined;
    }
    const fields = Array.isArray(record.fields)
      ? record.fields
          .map((field) => validateField(field))
          .filter((field): field is FieldSpec => Boolean(field))
      : [];
    return fields.length > 0 ? { kind: "resource", name: record.name, fields, reason } : undefined;
  }

  if (kind === "explain") return { kind: "explain", reason };

  return undefined;
}

function validateField(value: unknown): FieldSpec | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.name !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(record.name)) {
    return undefined;
  }
  const allowed = [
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
  const type =
    typeof record.type === "string" && allowed.includes(record.type)
      ? (record.type as FieldSpec["type"])
      : "string";
  const values = Array.isArray(record.values)
    ? record.values.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  if (type === "enum" && (!values || values.length === 0)) return undefined;

  return {
    name: record.name,
    type,
    optional: Boolean(record.optional),
    unique: Boolean(record.unique),
    ...(values ? { values } : {}),
  };
}
