/**
 * Small, marker-based text edits for generated source files. Generated projects
 * keep stable `// raw:*` markers so generators can extend them without an AST.
 */

export function insertBeforeMarker(
  content: string,
  marker: string,
  snippet: string,
): { content: string; changed: boolean } {
  const index = content.indexOf(marker);
  if (index === -1) return { content, changed: false };
  if (content.includes(snippet.trim())) return { content, changed: false };

  const lineStart = content.lastIndexOf("\n", index) + 1;
  const lineEnd = content.indexOf("\n", index);
  const indent = content.slice(lineStart, index);
  const rest = lineEnd === -1 ? "" : content.slice(lineEnd);
  const indented = snippet
    .trimEnd()
    .split("\n")
    .map((line) => (line.length > 0 ? `${indent}${line}` : line))
    .join("\n");

  return {
    content: `${content.slice(0, lineStart)}${indented}\n${indent}${marker}${rest}`,
    changed: true,
  };
}

export function insertAfterLine(
  content: string,
  anchor: string,
  snippet: string,
): { content: string; changed: boolean } {
  const index = content.indexOf(anchor);
  if (index === -1) return { content, changed: false };
  if (content.includes(snippet.trim())) return { content, changed: false };
  const end = index + anchor.length;
  return {
    content: `${content.slice(0, end)}\n${snippet.trimEnd()}${content.slice(end)}`,
    changed: true,
  };
}

export function appendImport(content: string, statement: string): string {
  if (content.includes(statement.trim())) return content;
  const lines = content.split("\n");
  let lastImport = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index]?.startsWith("import ")) lastImport = index;
  }
  lines.splice(lastImport + 1, 0, statement.trimEnd());
  return lines.join("\n");
}

/**
 * Add named imports to an existing `import { ... } from "module"` line, or
 * append a new import when the module is not imported yet.
 */
export function mergeNamedImport(
  content: string,
  statement: string,
): { content: string; changed: boolean } {
  const parsed = statement.match(/^import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["'];?$/);
  if (!parsed) return { content: appendImport(content, statement), changed: true };

  const requested = (parsed[1] as string)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const moduleName = parsed[2] as string;
  const linePattern = new RegExp(
    `^import\\s*\\{([^}]+)\\}\\s*from\\s*["']${escapeRegExp(moduleName)}["'];?$`,
    "m",
  );
  const match = content.match(linePattern);
  if (!match) return { content: appendImport(content, statement), changed: true };

  const existing = (match[1] as string)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const merged = [...new Set([...existing, ...requested])].sort((a, b) => a.localeCompare(b));
  if (merged.length === existing.length) return { content, changed: false };

  const replacement = `import { ${merged.join(", ")} } from "${moduleName}";`;
  return { content: content.replace(linePattern, replacement), changed: true };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function removeImport(
  content: string,
  statement: string,
): { content: string; changed: boolean } {
  const lines = content.split("\n");
  const index = lines.findIndex((line) => line.trim() === statement.trim());
  if (index === -1) return { content, changed: false };
  lines.splice(index, 1);
  return { content: lines.join("\n"), changed: true };
}

export function removeLine(content: string, line: string): { content: string; changed: boolean } {
  const lines = content.split("\n");
  const index = lines.findIndex((candidate) => candidate.trim() === line.trim());
  if (index === -1) return { content, changed: false };
  lines.splice(index, 1);
  return { content: lines.join("\n"), changed: true };
}

/** Remove a function or method by its declaration signature, using brace matching. */
export function removeFunction(
  content: string,
  signature: string,
): { content: string; changed: boolean } {
  const index = content.indexOf(signature);
  if (index === -1) return { content, changed: false };

  const braceStart = content.indexOf("{", index + signature.length);
  if (braceStart === -1) return { content, changed: false };

  let depth = 0;
  let cursor = braceStart;
  for (; cursor < content.length; cursor += 1) {
    const character = content[cursor];
    if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  if (depth !== 0) return { content, changed: false };

  let start = index;
  while (start > 0 && (content[start - 1] === " " || content[start - 1] === "\t")) start -= 1;
  if (content[start - 1] === "\n") start -= 1;

  let end = cursor + 1;
  if (content[end] === "\n") end += 1;

  return {
    content: `${content.slice(0, start)}${content.slice(end)}`,
    changed: true,
  };
}
