// The fields each bridge command may carry. A command with any other field, or a field of the wrong type, is refused.
const FIELDS = {
  tabs: [],
  rules: [],
  open: [],
  close: ["tab"],
  handoff: ["tab", "message"],
  handoffEnd: ["tab"],
  handoffStatus: ["tab"],
  cdp: ["tab", "method", "params"],
};
const REQUIRED = new Set(["tab", "method"]);
const TAB_ID = /^\d{1,12}$/;
const METHOD = /^[A-Z][A-Za-z]*\.[a-z][A-Za-z]*$/;
const MESSAGE_LENGTH_MAX = 500;
// Room for `browse type` with a long text; a page script that needs more is not a browser command.
const PARAMS_BYTES_MAX = 1_000_000;

const isPlainObject = (value) =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

const CHECKS = {
  tab: (value) => typeof value === "string" && TAB_ID.test(value),
  method: (value) => typeof value === "string" && METHOD.test(value),
  message: (value) => typeof value === "string" && value.length <= MESSAGE_LENGTH_MAX,
  params: (value) => isPlainObject(value) && JSON.stringify(value).length <= PARAMS_BYTES_MAX,
};

/** Returns the command when it matches its op's schema exactly, else throws. */
export function parseCommand(message) {
  if (!isPlainObject(message) || !Number.isSafeInteger(message.id)) {
    throw new Error("refused: a command must be an object with a whole-number id");
  }
  const { id, op, ...rest } = message;
  if (typeof op !== "string" || !Object.hasOwn(FIELDS, op)) {
    throw new Error(`refused: unknown op ${String(op)}`);
  }
  const allowed = FIELDS[op];
  for (const [key, value] of Object.entries(rest)) {
    if (!allowed.includes(key)) {
      throw new Error(`refused: ${op} does not take "${key}"`);
    }
    if (!CHECKS[key](value)) {
      throw new Error(`refused: ${op} has a malformed "${key}"`);
    }
  }
  const missing = allowed.find((key) => REQUIRED.has(key) && !Object.hasOwn(rest, key));
  if (missing) {
    throw new Error(`refused: ${op} needs "${missing}"`);
  }
  return { id, op, params: {}, ...rest };
}
