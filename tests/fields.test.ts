import { describe, expect, it } from "vitest";
import { parseFields, tsType, zodSchema } from "../src/domain/fields";

describe("fields", () => {
  it("parses names, types, and modifiers", () => {
    const fields = parseFields("title:string, body:text:optional, status:enum=draft|published");
    expect(fields).toEqual([
      { name: "title", type: "string", optional: false, unique: false },
      { name: "body", type: "text", optional: true, unique: false },
      {
        name: "status",
        type: "enum",
        optional: false,
        unique: false,
        values: ["draft", "published"],
      },
    ]);
  });

  it("supports unique fields", () => {
    const [email] = parseFields("email:string:unique");
    expect(email?.unique).toBe(true);
  });

  it("maps TypeScript and Zod types", () => {
    const [published] = parseFields("published:boolean:optional");
    expect(published).toBeDefined();
    if (!published) throw new Error("expected a parsed field");
    expect(tsType(published)).toBe("boolean");
    expect(zodSchema(published)).toBe("z.boolean().optional()");
  });

  it("rejects reserved and malformed fields", () => {
    expect(() => parseFields("id:string")).toThrow(/managed automatically/);
    expect(() => parseFields("bad-name:string")).toThrow(/not a valid identifier/);
    expect(() => parseFields("status:enum")).toThrow(/needs values/);
    expect(() => parseFields("name:wat")).toThrow(/Unknown field modifier/);
  });

  it("returns an empty list for empty input", () => {
    expect(parseFields(undefined)).toEqual([]);
    expect(parseFields("   ")).toEqual([]);
  });
});
