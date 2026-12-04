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
