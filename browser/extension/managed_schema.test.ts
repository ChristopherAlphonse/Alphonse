import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error plain JS module shared with the extension
import { DEFAULT_SETTINGS, MAXIMUM_SECURITY } from "./policy.js";

const here = import.meta.dir;
const read = (name: string) => JSON.parse(readFileSync(join(here, name), "utf8")) as Record<string, any>;
const schema = read("managed_schema.json");
const manifest = read("manifest.json");

describe("managed policy", () => {
  test("declares every rule, so an administrator can set or lock all of them", () => {
    const declared = Object.keys(schema["properties"]).toSorted();
    expect(declared).toEqual(Object.keys(DEFAULT_SETTINGS).toSorted());
  });
  test("uses the type of the rule and the help text Chrome shows", () => {
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
      const property = schema["properties"][key];
      expect(property.type).toBe(Array.isArray(fallback) ? "array" : "boolean");
      if (Array.isArray(fallback)) {
        expect(property.items).toEqual({ type: "string" });
      }
      expect(property.title).toBeTruthy();
      expect(property.description).toBeTruthy();
    }
  });
  test("the manifest points Chrome at this schema", () => {
    expect(manifest["storage"]?.managed_schema).toBe("managed_schema.json");
  });
  test("maximum security only turns restrictions on and never sets a site list", () => {
    for (const [key, value] of Object.entries(MAXIMUM_SECURITY)) {
      expect(Array.isArray(DEFAULT_SETTINGS[key])).toBe(false);
      expect(value).toBe(true);
    }
  });
});
