import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error plain JS module shared with the extension
import { DEFAULT_SETTINGS, MAXIMUM_SECURITY } from ".././policy.js";

type Property = { type: string; title?: string; description?: string; items?: { type: string } };
type Schema = { properties: Record<string, Property> };
type Manifest = { storage?: { managed_schema?: string } };

const here = join(import.meta.dir, "..");
// eslint-disable-next-line typescript/no-unsafe-type-assertion -- the test checks every field below
const schema = JSON.parse(readFileSync(join(here, "managed_schema.json"), "utf8")) as Schema;
// eslint-disable-next-line typescript/no-unsafe-type-assertion -- the test checks every field below
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8")) as Manifest;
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
