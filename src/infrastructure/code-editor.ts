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
