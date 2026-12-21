export const FAB_ICON_PATHS = [
  "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
] as const;

export const SIDE_OFF_CLASS = "edside-off";
export const DIFF_FILE = "changes.diff";
export const READ_ONLY_STATUS = "Read only";
export const COMMENT_PLACEHOLDER = "Say what should change in these lines";
export const COMMENT_HINT = "Cmd+Enter sends. Unsaved edits are saved first.";
export const READ_ONLY_COMMENT_HINT = "Cmd+Enter sends.";
export const FAB_LABEL = "Comment on this file";
export const LOCKED_LINE_TITLE = "This line steers the board and cannot be changed here";
export const NO_ANSWER_AFTER_RELOAD = "No answer arrived before the page reloaded.";
export const NO_ANSWER = "The agent did not answer.";

export const NO_AUTOFILL = {
  autoComplete: "off",
  autoCorrect: "off",
  autoCapitalize: "off",
  "data-1p-ignore": "",
  "data-lpignore": "true",
  "data-form-type": "other",
} as const;
