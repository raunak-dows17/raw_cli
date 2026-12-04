const IRREGULAR_PLURALS: Record<string, string> = {
  person: "people",
  child: "children",
  man: "men",
  woman: "women",
  mouse: "mice",
  goose: "geese",
  tooth: "teeth",
  foot: "feet",
  ox: "oxen",
  datum: "data",
  analysis: "analyses",
  crisis: "crises",
  status: "statuses",
};

const IRREGULAR_SINGULARS: Record<string, string> = Object.fromEntries(
  Object.entries(IRREGULAR_PLURALS).map(([singular, plural]) => [plural, singular]),
);

export function words(input: string): string[] {
  return input
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

export function toKebab(input: string): string {
  return words(input).join("-");
}

export function toSnake(input: string): string {
  return words(input).join("_");
}

export function toCamel(input: string): string {
  return words(input)
    .map((word, index) => (index === 0 ? word : capitalize(word)))
    .join("");
}

export function toPascal(input: string): string {
  return words(input).map(capitalize).join("");
}

export function capitalize(input: string): string {
  return input.charAt(0).toUpperCase() + input.slice(1);
}

export function pluralize(input: string): string {
  const lower = input.toLowerCase();
  if (IRREGULAR_PLURALS[lower]) return IRREGULAR_PLURALS[lower] as string;
  if (lower.endsWith("y") && !/[aeiou]y$/.test(lower)) return `${input.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(lower)) return `${input}es`;
  return `${input}s`;
}

export function singularize(input: string): string {
  const lower = input.toLowerCase();
  if (IRREGULAR_SINGULARS[lower]) return IRREGULAR_SINGULARS[lower] as string;
  if (lower.endsWith("ies")) return `${input.slice(0, -3)}y`;
  if (/(ses|xes|zes|ches|shes)$/.test(lower)) return input.slice(0, -2);
  if (lower.endsWith("s") && !lower.endsWith("ss")) return input.slice(0, -1);
  return input;
}

export function isValidIdentifier(input: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(input);
}

export function assertIdentifier(input: string, label: string): void {
  if (!isValidIdentifier(input)) {
    throw new Error(`${label} "${input}" is not a valid JavaScript identifier`);
  }
}

export function resourceNames(input: string): {
  raw: string;
  singular: string;
  plural: string;
  pascal: string;
  pascalPlural: string;
  camel: string;
  camelPlural: string;
  kebab: string;
  kebabPlural: string;
  snake: string;
  snakePlural: string;
  table: string;
} {
  const raw = toCamel(input);
  assertIdentifier(raw, "Resource name");
  const singular = singularize(raw);
  const plural = pluralize(singular);
  return {
    raw,
    singular,
    plural,
    pascal: toPascal(singular),
    pascalPlural: toPascal(plural),
    camel: toCamel(singular),
    camelPlural: toCamel(plural),
    kebab: toKebab(singular),
    kebabPlural: toKebab(plural),
    snake: toSnake(singular),
    snakePlural: toSnake(plural),
    table: toSnake(plural),
  };
}
