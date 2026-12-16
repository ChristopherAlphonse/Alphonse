const FIELDS = {
  tabs: [],
  rules: [],
  open: [],
  close: ["tab"],
  handoff: ["tab", "message", "agent", "untilGone", "untilUrl"],
  intent: ["tab", "action", "target"],
  handoffEnd: ["tab"],
  handoffStatus: ["tab"],
  cdp: ["tab", "method", "params"],
  body: ["tab", "match"],
  frames: ["tab"],
  frameEval: ["tab", "frame", "expression"],
};
const REQUIRED = new Set(["tab", "method", "match", "frame", "expression", "action"]);
const TAB_ID = /^\d{1,12}$/;
const METHOD = /^[A-Z][A-Za-z]*\.[a-z][A-Za-z]*$/;
const MESSAGE_LENGTH_MAX = 500;
const MATCH_LENGTH_MAX = 500;
const EXPRESSION_LENGTH_MAX = 100_000;
const FRAME_ID = /^[A-Za-z0-9._-]{1,64}$/;
const PARAMS_BYTES_MAX = 1_000_000;
const AGENT_LENGTH_MAX = 60;
const UNTIL_LENGTH_MAX = 500;
const INTENT_ACTION_MAX = 120;
const TARGET_LENGTH_MAX = 500;

const shortText = (max) => (value) =>
  typeof value === "string" && value.length > 0 && value.length <= max && !/[\r\n]/.test(value);

const isPlainObject = (value) =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

const CHECKS = {
  tab: (value) => typeof value === "string" && TAB_ID.test(value),
  method: (value) => typeof value === "string" && METHOD.test(value),
  message: (value) => typeof value === "string" && value.length <= MESSAGE_LENGTH_MAX,
  agent: shortText(AGENT_LENGTH_MAX),
  untilGone: shortText(UNTIL_LENGTH_MAX),
  untilUrl: shortText(UNTIL_LENGTH_MAX),
  action: shortText(INTENT_ACTION_MAX),
  target: shortText(TARGET_LENGTH_MAX),
  match: (value) =>
    typeof value === "string" && value.length > 0 && value.length <= MATCH_LENGTH_MAX,
  frame: (value) => typeof value === "string" && FRAME_ID.test(value),
  expression: (value) =>
    typeof value === "string" && value.length > 0 && value.length <= EXPRESSION_LENGTH_MAX,
  params: (value) => isPlainObject(value) && JSON.stringify(value).length <= PARAMS_BYTES_MAX,
};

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
