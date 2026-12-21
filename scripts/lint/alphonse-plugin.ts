import { noLowValueComments } from "./no-low-value-comments.ts";

type Node = { type: string; value?: unknown; name?: unknown; property?: Node };
type Call = Node & { callee: Node; arguments: Node[] };
type Context = { report(problem: { node: Node; message: string }): void };

/**
 * Callees whose boolean argument is a value, not a mode switch: React state and refs, promise
 * settlers, `need`'s condition, test matchers, and DOM methods whose signatures we do not own.
 */
const BOOLEAN_VALUE_CALLEES = new Set([
  "addEventListener",
  "removeEventListener",
  "importNode",
  "cloneNode",
  "toggle",
  "useState",
  "useRef",
  "resolve",
  "done",
  "need",
  "toBe",
  "toEqual",
  "toStrictEqual",
]);
const STATE_SETTER = /^set[A-Z]/;

const isBooleanLiteral = (node: Node): boolean =>
  node.type === "Literal" && typeof node.value === "boolean";

const identifierName = (node: Node | undefined): string =>
  node?.type === "Identifier" && typeof node.name === "string" ? node.name : "";

const calleeName = (callee: Node): string =>
  callee.type === "MemberExpression" ? identifierName(callee.property) : identifierName(callee);

function checkCall(context: Context, node: Call): void {
  const name = calleeName(node.callee);
  const takesBooleanValue = BOOLEAN_VALUE_CALLEES.has(name) || STATE_SETTER.test(name);
  if (takesBooleanValue) {
    return;
  }
  for (const argument of node.arguments.filter(isBooleanLiteral)) {
    context.report({
      node: argument,
      message: `Bare boolean passed to ${name || "a call"}: name the mode with a string union, an options object, or two functions.`,
    });
  }
}

/**
 * Alphonse's own oxlint rules, loaded through `jsPlugins` in `.oxlintrc.json`.
 *
 * `no-boolean-argument` reports `true`/`false` passed straight to a call: a reader cannot tell
 * what `flock(fd, path, true)` means without opening `flock`. `no-low-value-comments` reports
 * comments that only repeat the code (see {@link noLowValueComments}).
 */
export default {
  meta: { name: "alphonse" },
  rules: {
    "no-boolean-argument": {
      meta: { type: "suggestion", docs: { description: "Disallow bare boolean arguments" } },
      create: (context: Context) => ({
        CallExpression: (node: Call) => checkCall(context, node),
        NewExpression: (node: Call) => checkCall(context, node),
      }),
    },
    "no-low-value-comments": noLowValueComments,
  },
};
