import { basename } from "node:path";
import { FOLDER_READS } from "./folder-git.ts";
import { words } from "./shell.ts";

const GIT_GLOBAL_OPTION = "put no option but `-C <dir>` between git and the verb";
const FOLDER_GIT = `in another folder git may only read: \`git -C <dir>\` takes ${FOLDER_READS.join(", ")}`;
const STAY_ON_BRANCH =
  "stay on the branch you are on: a job already has its own worktree and branch";
const EDIT_TOOL = "use your file edit or write tool";
const READ_TOOL = "use `cat`, `head`, `tail`, `rg` or `sed -n '1,20p' <file>`";
const NO_WRAPPER = "run the command directly, with no wrapper";
const NO_SCRIPT = "run one plain command per call, with no loop, condition or inline script";
const NO_INSTALL =
  "use what is already installed; `bun install --frozen-lockfile` is the only install allowed";

const INSTEAD: Record<string, string> = {
  "git -C": FOLDER_GIT,
  "git -c": GIT_GLOBAL_OPTION,
  "git --no-pager": GIT_GLOBAL_OPTION,
  "git commit":
    "never amend or skip hooks; rules also match the message text, so leave a separate -n, SKIP= and --no-verify out of it",
  "git grep": "use `rg`",
  "git mv": "write the new file, then `git rm` the old one",
  "git restore": "edit the file back with your edit tool; `git diff` shows what changed",
  "git stash": "leave the changes in the worktree; `git diff` shows them",
  "git switch": STAY_ON_BRANCH,
  "git checkout": `${STAY_ON_BRANCH}; to undo an edit, edit the file back`,
  awk: READ_TOOL,
  less: READ_TOOL,
  more: READ_TOOL,
  nl: READ_TOOL,
  cp: EDIT_TOOL,
  mv: `${EDIT_TOOL}, then \`git rm\` the old path if it is tracked`,
  rm: "use `git rm <path>` for a tracked file, and leave an untracked one",
  tee: EDIT_TOOL,
  touch: EDIT_TOOL,
  env: NO_WRAPPER,
  export: NO_WRAPPER,
  nohup: NO_WRAPPER,
  time: NO_WRAPPER,
  timeout: NO_WRAPPER,
  xargs: "pass the files as arguments, like `wc -l $(rg --files src)`",
  "[": "use `test`, like `test -f <file>`",
  for: NO_SCRIPT,
  if: NO_SCRIPT,
  while: NO_SCRIPT,
  bash: NO_SCRIPT,
  sh: NO_SCRIPT,
  node: NO_SCRIPT,
  python: NO_SCRIPT,
  python3: NO_SCRIPT,
  bunx: "use the project's own `bun run <script>`",
  "bun add": NO_INSTALL,
  "bun install": NO_INSTALL,
  "npm ci": NO_INSTALL,
  "npm install": NO_INSTALL,
  "pnpm install": NO_INSTALL,
  "yarn install": NO_INSTALL,
};
const VARIABLE_PREFIX = /^\w+=/;

const known = (name: string): string | undefined =>
  Object.hasOwn(INSTEAD, name) ? INSTEAD[name] : undefined;

/** The allowed way to do what a refused command wanted, or "" when there is none to offer. */
export function insteadOf(segment: string): string {
  const [first = "", second = ""] = words(segment);
  if (VARIABLE_PREFIX.test(first)) {
    return NO_WRAPPER;
  }
  const command = basename(first);
  return known(`${command} ${second}`) ?? known(command) ?? "";
}
