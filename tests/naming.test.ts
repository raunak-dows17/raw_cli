import { describe, expect, it } from "vitest";
import {
  pluralize,
  resourceNames,
  singularize,
  toCamel,
  toKebab,
  toPascal,
  toSnake,
} from "../src/domain/naming";

describe("naming", () => {
  it("converts between cases", () => {
    expect(toKebab("PostComment")).toBe("post-comment");
    expect(toSnake("PostComment")).toBe("post_comment");
    expect(toCamel("post comment")).toBe("postComment");
    expect(toPascal("post_comment")).toBe("PostComment");
  });

  it("pluralizes regular and irregular words", () => {
    expect(pluralize("post")).toBe("posts");
    expect(pluralize("category")).toBe("categories");
    expect(pluralize("box")).toBe("boxes");
    expect(pluralize("person")).toBe("people");
    expect(singularize("people")).toBe("person");
    expect(singularize("categories")).toBe("category");
  });

  it("builds a complete resource name set", () => {
    const names = resourceNames("blog-post");
    expect(names).toMatchObject({
      singular: "blogPost",
      plural: "blogPosts",
      pascal: "BlogPost",
      pascalPlural: "BlogPosts",
      kebab: "blog-post",
      kebabPlural: "blog-posts",
      snakePlural: "blog_posts",
    });
  });

  it("rejects invalid identifiers", () => {
    expect(() => resourceNames("123 bad")).toThrow(/not a valid JavaScript identifier/);
  });
});
