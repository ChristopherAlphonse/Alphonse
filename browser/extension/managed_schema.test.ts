import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error plain JS module shared with the extension
import { DEFAULT_SETTINGS, MAXIMUM_SECURITY } from "./policy.js";

type Property = { type: string; title?: string; description?: string; items?: { type: string } };
type Schema = { properties: Record<string, Property> };
type Manifest = { storage?: { managed_schema?: string } };

const here = import.meta.dir;
function readJson(name: string): unknown {
  return JSON.parse(readFileSync(join(here, name), "utf8"));
}
function isSchema(v: unknown): v is Schema {
  return typeof v === "object" && v !== null && "properties" in v;
}
function isManifest(v: unknown): v is Manifest {
  return typeof v === "object" && v !== null;
}
const rawSchema = readJson("managed_schema.json");
const rawManifest = readJson("manifest.json");
if (!isSchema(rawSchema)) {
  throw new Error("managed_schema.json is not a Schema");
}
if (!isManifest(rawManifest)) {
  throw new Error("manifest.json is not a Manifest");
}
const schema: Schema = rawSchema;
const manifest: Manifest = rawManifest;
const optionsHtml = readFileSync(join(here, "options.html"), "utf8");

describe("managed policy", () => {
  test("declares every rule, so an administrator can set or lock all of them", () => {
    expect(Object.keys(schema.properties).toSorted()).toEqual(
      Object.keys(DEFAULT_SETTINGS).toSorted(),
    );
  });
  test("uses the type of the rule and the help text Chrome shows", () => {
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
      const property = schema.properties[key];
      expect(property?.type).toBe(Array.isArray(fallback) ? "array" : "boolean");
      if (Array.isArray(fallback)) {
        expect(property?.items).toEqual({ type: "string" });
      }
      expect(property?.title).toBeTruthy();
      expect(property?.description).toBeTruthy();
    }
  });
  test("the manifest points Chrome at this schema", () => {
    expect(manifest.storage?.managed_schema).toBe("managed_schema.json");
  });
  test("the options page has a control for every rule", () => {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      const control = Array.isArray(DEFAULT_SETTINGS[key]) ? "data-list" : "data-setting";
      expect(optionsHtml).toContain(`${control}="${key}"`);
    }
  });
  test("maximum security covers every switch except pause", () => {
    const switches = Object.entries(DEFAULT_SETTINGS)
      .filter(([key, value]) => typeof value === "boolean" && key !== "paused")
      .map(([key]) => key)
      .toSorted();
    expect(Object.keys(MAXIMUM_SECURITY).toSorted()).toEqual(switches);
    for (const value of Object.values(MAXIMUM_SECURITY)) {
      expect(value).toBe(true);
    }
  });
});
