import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
// @ts-expect-error plain JS module shared with the extension
import { DEFAULT_SETTINGS } from "../extension/policy.js";
import { parseRequest } from "./bridge.ts";
import { elevatedFrom, record } from "./util.ts";

// The acceptance criteria for one objective: an agent using the browser can never turn that access into running
// code, installing packages or reaching the local machine. Each test reads the shipped files, so a change that
// breaks a rule fails here even when no other test covers that code.

const BROWSER = resolve(import.meta.dir, "..");
const REPO = resolve(BROWSER, "..");
const EXTENSION = join(BROWSER, "extension");

function filesUnder(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => pattern.test(path) && !/node_modules/.test(path));
}

const isShipped = (path: string) => !/\.test\.ts$|[\\/]e2e[\\/]|\.d\.ts$/.test(path);
const extensionCode = filesUnder(EXTENSION, /\.js$/).filter(isShipped);
const controllerCode = filesUnder(join(BROWSER, "scripts"), /\.ts$/).filter(isShipped);
const allCode = [
  ...extensionCode,
  ...controllerCode,
  ...filesUnder(EXTENSION, /\.ts$/).filter(isShipped),
];
const source = (path: string) => readFileSync(path, "utf8");
const name = (path: string) => relative(BROWSER, path).replaceAll("\\", "/");

/** Every match of `pattern` in the given files, as "file: match", so a failure names the offending line. */
function findings(files: string[], pattern: RegExp): string[] {
  return files.flatMap((path) =>
    [
      ...source(path).matchAll(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`)),
    ].map((match) => `${name(path)}: ${match[0]}`),
  );
}

const manifest = record(JSON.parse(source(join(EXTENSION, "manifest.json"))) as unknown);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

describe("offline supply chain", () => {
  test("the extension contains no remote executable dependency", () => {
    const htmlScripts = filesUnder(EXTENSION, /\.html$/).flatMap((path) =>
      [...source(path).matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1] ?? ""),
    );
    expect(htmlScripts.filter((src) => /^[a-z]+:|^\/\//i.test(src))).toEqual([]);
    expect(findings(extensionCode, /\bimportScripts\s*\(|<script[^>]+src="https?:/)).toEqual([]);
  });

  test("every import is a local file, a Node or Bun builtin; none is remote or computed", () => {
    const specifiers = allCode.flatMap((path) =>
      [
        ...source(path).matchAll(/\b(?:from|import)\s*["']([^"']+)["']|\bimport\s*\(\s*([^)]*)\)/g),
      ].map((match) => ({ path, spec: match[1] ?? `import(${match[2] ?? ""})` })),
    );
    const bad = specifiers.filter(
      ({ path, spec }) =>
        !(/^\.\.?\//.test(spec) && existsSync(resolve(dirname(path), spec))) &&
        !/^(node|bun):|^bun$/.test(spec),
    );
    expect(bad.map(({ path, spec }) => `${name(path)}: ${spec}`)).toEqual([]);
  });

  test("the extension talks only to the local bridge", () => {
    const targets = findings(extensionCode, /\b(fetch|new WebSocket)\s*\(\s*`[^`]*`/);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.filter((hit) => !hit.includes("//127.0.0.1:"))).toEqual([]);
    expect(findings(extensionCode, /\b(fetch|new WebSocket)\s*\(\s*(?!`)/)).toEqual([]);
  });

  test("build dependencies are pinned and CI installs exactly the lockfile", () => {
    const pkg = record(JSON.parse(source(join(REPO, "package.json"))) as unknown);
    const versions = ["dependencies", "devDependencies", "optionalDependencies"].flatMap((key) =>
      Object.entries(record(pkg[key])),
    );
    expect(
      versions.filter(([, version]) => !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(String(version))),
    ).toEqual([]);
    expect(existsSync(join(REPO, "bun.lock"))).toBe(true);
    const installs = findings(
      filesUnder(join(REPO, ".github", "workflows"), /\.ya?ml$/),
      /bun install[^\n]*/,
    );
    expect(installs.length).toBeGreaterThan(0);
    expect(installs.filter((line) => !line.includes("--frozen-lockfile"))).toEqual([]);
  });
});

describe("no code execution", () => {
  test("no eval, Function constructor, string timers or WebAssembly in the extension or controller", () => {
    expect(
      findings(
        allCode,
        /(?<!async |\.)\beval\s*\(|\bnew\s+Function\b|(?<![\w.])Function\s*\(|\bset(Timeout|Interval)\s*\(\s*["'`]|\bWebAssembly\./,
      ),
    ).toEqual([]);
  });

  test("the manifest's content security policy allows only the extension's own scripts", () => {
    const policy = String(record(manifest["content_security_policy"])["extension_pages"]);
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("object-src 'self'");
    expect(policy).not.toMatch(/unsafe|https?:|\*|data:|blob:/);
  });

  test("no chrome.scripting: agent code never runs inside the extension", () => {
    expect(strings(manifest["permissions"])).not.toContain("scripting");
    expect(findings(extensionCode, /chrome\.scripting/)).toEqual([]);
  });
});

describe("no path from the agent to the machine", () => {
  // Each is a fixed program chosen by our code; no request can name what runs or with which arguments.
  const ALLOWED_PROGRAMS = new Set([
    "process.execPath",
    '"ps"',
    '"open"',
    '"pbcopy"',
    "windowsWhoami(",
  ]);

  test("processes start only from a fixed list of programs, and never from the extension or the bridge", () => {
    const calls = findings(
      controllerCode,
      /(?<![\w.])(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(\s*[^,)]*|Bun\.spawn(Sync)?\s*\(\s*\[?\s*[^,)\]]*/,
    );
    const programs = calls.map((hit) => hit.replace(/^[^:]+: [\w.]+\s*\(\s*\[?\s*/, ""));
    expect(programs.filter((program) => !ALLOWED_PROGRAMS.has(program.trim()))).toEqual([]);
    expect(
      findings(
        [...extensionCode, join(BROWSER, "scripts", "bridge.ts")],
        /child_process|Bun\.spawn/,
      ),
    ).toEqual([]);
  });

  test("nothing installs packages at run time", () => {
    expect(
      findings(
        allCode,
        /\b(npm|pnpm|yarn)\s+(i|install|add)\b|\bbun\s+(add|install|x)\b|\bnpx\b|\bbunx\b/,
      ),
    ).toEqual([]);
  });

  test("the extension asks for no host access, native messaging or cookies", () => {
    const ALLOWED_PERMISSIONS = [
      "debugger",
      "tabs",
      "tabGroups",
      "alarms",
      "downloads",
      "storage",
      "sidePanel",
      "contextMenus",
    ];
    expect(
      strings(manifest["permissions"]).filter((perm) => !ALLOWED_PERMISSIONS.includes(perm)),
    ).toEqual([]);
    for (const key of ["host_permissions", "optional_host_permissions", "optional_permissions"]) {
      expect(strings(manifest[key])).toEqual([]);
    }
  });

  test("the controller refuses an administrator or System token", () => {
    expect(elevatedFrom("Mandatory Label\\Medium Mandatory Level Label S-1-16-8192")).toBe(false);
    expect(elevatedFrom("Mandatory Label\\High Mandatory Level Label S-1-16-12288")).toBe(true);
    expect(elevatedFrom("Mandatory Label\\System Mandatory Level Label S-1-16-16384")).toBe(true);
    expect(source(join(BROWSER, "scripts", "bridge.ts"))).toMatch(
      /export function runBridge\(\): void \{\s*refuseElevated\(\);/,
    );
  });

  test("an unreadable token on Windows counts as elevated, never as safe", () => {
    const util = source(join(BROWSER, "scripts", "util.ts"));
    expect(util).toMatch(/spawnSync\(windowsWhoami\(\)/);
    expect(util).toMatch(/run\.status !== 0 \|\|/);
  });
});

describe("web pages cannot drive the extension", () => {
  test("no content scripts, external connections or resources pages can reach", () => {
    for (const key of ["content_scripts", "externally_connectable", "web_accessible_resources"]) {
      expect(manifest[key]).toBeUndefined();
    }
    expect(
      findings(
        extensionCode,
        /runtime\.(onMessage|onMessageExternal|onConnect|onConnectExternal)\b/,
      ),
    ).toEqual([]);
  });

  test("downloads are blocked by default and never opened", () => {
    expect(record(DEFAULT_SETTINGS)["blockDownloads"]).toBe(true);
    expect(findings(extensionCode, /downloads\.(open|show|acceptDanger)\b/)).toEqual([]);
  });

  test("the bridge accepts only known commands with only their own, well-typed fields", () => {
    expect(parseRequest({ op: "tabs" })).toEqual({ op: "tabs" });
    expect(
      parseRequest({
        op: "cdp",
        tab: "12",
        method: "Page.navigate",
        params: { url: "https://a.b" },
      }),
    ).toEqual({
      op: "cdp",
      tab: "12",
      method: "Page.navigate",
      params: { url: "https://a.b" },
    });
    for (const bad of [
      {},
      { op: "exec", command: "calc.exe" },
      { op: "__proto__" },
      { op: "tabs", extra: 1 },
      { op: "close", tab: "12; rm -rf /" },
      { op: "cdp", tab: "1", method: "Page.navigate()", params: {} },
      { op: "cdp", tab: "1", method: "Page.navigate", params: "x" },
      { op: "events", tab: "1", kinds: ["console", "files"] },
      { op: "handoff", tab: "1", message: 5 },
    ]) {
      expect(parseRequest(bad)).toBeNull();
    }
  });
});
