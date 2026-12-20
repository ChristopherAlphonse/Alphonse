const vscode = require("vscode");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PROMPT = "Use the alphonse skill";
const FIRST_WORKSPACE_FOLDER_INDEX = 0;
const MISSING_BINARY_CODES = new Set(["ENOENT", "EACCES", "ENOTDIR"]);

const MODEL = "claude-opus-5.5";
const EFFORT = "high";
const KIRO = "kiro-cli";

const SEARCH = [
  ...(process.env.PATH ?? "").split(path.delimiter),
  path.join(os.homedir(), ".local", "bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
];

const installed = (bin) =>
  SEARCH.some((dir) => {
    try {
      fs.accessSync(path.join(dir, bin), fs.constants.X_OK);
      return true;
    } catch (error) {
      if (MISSING_BINARY_CODES.has(error.code)) {
        return false;
      }
      throw error;
    }
  });

function open() {
  if (!installed(KIRO)) {
    vscode.window.showErrorMessage(`Alphonse: ${KIRO} not found on this machine.`);
    return;
  }
  const terminal = vscode.window.createTerminal({
    name: "Alphonse (kiro)",
    cwd: vscode.workspace.workspaceFolders?.[FIRST_WORKSPACE_FOLDER_INDEX]?.uri,
    location: { viewColumn: vscode.ViewColumn.Active },
  });
  terminal.show();
  terminal.sendText(`${KIRO} chat --model ${MODEL} --effort ${EFFORT} ${JSON.stringify(PROMPT)}`);
}

exports.activate = (ctx) =>
  ctx.subscriptions.push(vscode.commands.registerCommand("alphonse.open", open));
