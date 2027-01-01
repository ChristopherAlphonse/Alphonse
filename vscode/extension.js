const vscode = require("vscode");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PROMPT = "Use the alphonse skill";
const FIRST_WORKSPACE_FOLDER_INDEX = 0;
const MISSING_BINARY_CODES = new Set(["ENOENT", "EACCES", "ENOTDIR"]);

const CLAUDE_MODEL = "opus";
const CLAUDE_FALLBACK_MODEL = "sonnet";
const KIRO_MODEL = "claude-opus-5.5";
const EFFORT = "high";

const CLIS = {
  claude: {
    bin: "claude",
    line: (prompt) =>
      `claude --model ${CLAUDE_MODEL} --fallback-model ${CLAUDE_FALLBACK_MODEL} --effort ${EFFORT} ${prompt}`,
  },
  // why: OpenCode takes a provider/model id and has no effort flag, so it is not pinned
  opencode: {
    bin: "opencode",
    line: (prompt) => `opencode --prompt ${prompt}`,
  },
  kiro: {
    bin: "kiro-cli",
    line: (prompt) => `kiro-cli chat --model ${KIRO_MODEL} --effort ${EFFORT} ${prompt}`,
  },
};

const EXTRA_DIRS = [".local/bin", ".opencode/bin", ".claude/local"].map((dir) =>
  path.join(os.homedir(), dir),
);
const SEARCH = [
  ...(process.env.PATH ?? "").split(path.delimiter),
  ...EXTRA_DIRS,
  "/opt/homebrew/bin",
  "/usr/local/bin",
];

// why: Windows binaries carry an extension (claude.exe, opencode.cmd), listed in PATHEXT
const extensions = () =>
  process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];

const installed = (bin) =>
  SEARCH.some((dir) =>
    extensions().some((ext) => {
      try {
        fs.accessSync(path.join(dir, bin + ext), fs.constants.X_OK);
        return true;
      } catch (error) {
        if (MISSING_BINARY_CODES.has(error.code)) {
          return false;
        }
        throw error;
      }
    }),
  );

function open() {
  const configured = vscode.workspace.getConfiguration("alphonse").get("clis", Object.keys(CLIS));
  const order = Array.isArray(configured) ? configured : Object.keys(CLIS);
  const knownConfigured = order.filter((key) => key in CLIS);
  const isKnownAndInstalled = (key) => installed(CLIS[key].bin);
  const name = knownConfigured.find(isKnownAndInstalled);
  if (!name) {
    if (knownConfigured.length === 0) {
      vscode.window.showErrorMessage(
        `Alphonse: no known CLIs configured. Known: ${Object.keys(CLIS).join(", ")}.`,
      );
      return;
    }
    vscode.window.showErrorMessage(
      `Alphonse: none of ${knownConfigured.join(", ")} found on this machine.`,
    );
    return;
  }
  const terminal = vscode.window.createTerminal({
    name: `Alphonse (${name})`,
    cwd: vscode.workspace.workspaceFolders?.[FIRST_WORKSPACE_FOLDER_INDEX]?.uri,
    location: { viewColumn: vscode.ViewColumn.Active },
  });
  terminal.show();
  terminal.sendText(CLIS[name].line(JSON.stringify(PROMPT)));
}

exports.activate = (ctx) =>
  ctx.subscriptions.push(vscode.commands.registerCommand("alphonse.open", open));
