export function mergeEnvFile(existing: string, values: Record<string, string>): string {
  const lines = existing.split(/\r?\n/);
  const present = new Set(
    lines
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=/)?.[1])
      .filter((key): key is string => Boolean(key)),
  );

  const additions: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (!present.has(key)) additions.push(`${key}=${value}`);
  }

  if (additions.length === 0) return existing;
  const base = existing.endsWith("\n") || existing.length === 0 ? existing : `${existing}\n`;
  return `${base}${additions.join("\n")}\n`;
}

export function envExample(existing: string, keys: string[]): string {
  let result = existing;
  for (const key of keys) {
    if (new RegExp(`^\\s*${key}\\s*=`, "m").test(result)) continue;
    result = `${result}${result.endsWith("\n") || result.length === 0 ? "" : "\n"}${key}=replace-me\n`;
  }
  return result;
}
