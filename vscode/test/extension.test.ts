import fs from "node:fs";
import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";

type Handler = () => void;
const noop = (): undefined => undefined;
const VIEW_COLUMN_ACTIVE = -1;
const state = {
  clis: undefined as unknown,
  handler: undefined as Handler | undefined,
  sent: [] as string[],
  terminals: [] as { name: string; location?: unknown }[],
  errors: [] as string[],
};

mock.module("vscode", () => ({
  ViewColumn: { Active: VIEW_COLUMN_ACTIVE },
  commands: {
    registerCommand: (_id: string, handler: Handler) => {
      state.handler = handler;
      return { dispose: noop };
    },
  },
  window: {
    createTerminal: (options: { name: string; location?: unknown }) => {
      state.terminals.push(options);
      return { show: noop, sendText: (text: string) => state.sent.push(text) };
    },
    showErrorMessage: (message: string) => state.errors.push(message),
  },
  workspace: {
    workspaceFolders: [{ uri: "file:///repo" }],
    getConfiguration: () => ({
      get: (_key: string, fallback: unknown) => state.clis ?? fallback,
    }),
  },
}));

const present = (...bins: string[]) =>
  spyOn(fs, "accessSync").mockImplementation(((file: string) => {
    if (!bins.some((bin) => file.endsWith(`/${bin}`))) {
      throw Object.assign(new Error("missing"), { code: "ENOENT" });
    }
  }) as typeof fs.accessSync);

const CLAUDE_LINE = 'claude --model claude-opus-5.5 --effort high "Use the alphonse skill"';
const KIRO_LINE = 'kiro-cli chat --model claude-opus-5.5 --effort high "Use the alphonse skill"';
const OPENCODE_LINE = 'opencode --prompt "Use the alphonse skill"';

const run = () => state.handler?.();

beforeAll(async () => {
  const { activate } = await import("../extension.js");
  activate({ subscriptions: [] });
});

afterEach(() => {
  state.clis = undefined;
  state.sent = [];
  state.terminals = [];
  state.errors = [];
  mock.restore();
});

test("the extension registers the alphonse.open command", () => {
  expect(state.handler).toBeFunction();
});

test("launches the first configured CLI that is installed", () => {
  present("claude", "kiro-cli");
  run();
  expect(state.terminals).toEqual([expect.objectContaining({ name: "Alphonse (claude)" })]);
  expect(state.sent).toEqual([CLAUDE_LINE]);
});

test("skips a CLI that is not installed and takes the next one", () => {
  present("kiro-cli");
  run();
  const [terminal] = state.terminals;
  expect(terminal?.name).toBe("Alphonse (kiro)");
  expect(terminal?.location).toEqual({ viewColumn: VIEW_COLUMN_ACTIVE });
  expect(state.sent).toEqual([KIRO_LINE]);
});

test("Claude and Kiro carry the same model and effort flags", () => {
  const flags = (line: string | undefined) => /--model \S+ --effort \S+/.exec(line ?? "")?.[0];
  present("claude", "kiro-cli");
  state.clis = ["claude"];
  run();
  state.clis = ["kiro"];
  run();
  const [claudeLine, kiroLine] = state.sent;
  expect(flags(claudeLine)).toBe("--model claude-opus-5.5 --effort high");
  expect(flags(kiroLine)).toBe(flags(claudeLine));
});

test("OpenCode is not pinned to a model or effort", () => {
  present("opencode");
  state.clis = ["opencode"];
  run();
  expect(state.sent).toEqual([OPENCODE_LINE]);
});

test("the configured order wins over the default order", () => {
  present("claude", "opencode");
  state.clis = ["opencode", "claude"];
  run();
  expect(state.sent).toEqual([OPENCODE_LINE]);
});

test("shows an error and opens no terminal when nothing is installed", () => {
  present();
  run();
  expect(state.terminals).toEqual([]);
  expect(state.errors).toEqual(["Alphonse: none of claude, opencode, kiro found on this machine."]);
});

test("ignores unknown CLI names and a setting that is not a list", () => {
  present("claude");
  state.clis = ["vim", "claude"];
  run();
  expect(state.sent).toEqual([CLAUDE_LINE]);

  state.sent = [];
  state.clis = "claude";
  run();
  expect(state.sent).toEqual([CLAUDE_LINE]);
});

test("an unexpected filesystem error is not swallowed", () => {
  spyOn(fs, "accessSync").mockImplementation((() => {
    throw Object.assign(new Error("boom"), { code: "EIO" });
  }) as typeof fs.accessSync);
  expect(() => run()).toThrow("boom");
});

test("the shortcut is ctrl+alt+a on Windows and Linux and cmd+alt+a on macOS", async () => {
  const manifest = await Bun.file(`${import.meta.dir}/../package.json`).json();
  const binding = manifest.contributes.keybindings.find(
    (entry: { command: string }) => entry.command === "alphonse.open",
  );
  expect(binding.key).toBe("ctrl+alt+a");
  expect(binding.mac).toBe("cmd+alt+a");
});
