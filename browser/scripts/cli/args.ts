import {
  DEFAULT_BASELINE,
  HANDOFF_TIMEOUT_S,
  SMALL_SCREENSHOT_EDGE_MAX,
  TEXT_CHARS_MAX,
} from "../shared/config.ts";

export const USAGE = `usage: browse.ts <command>
  launch                     start the bridge and report whether the extension in your real Chrome is connected
  stop                       stop the bridge; the next command starts it again
  pair [--revoke]            print a one-time code to enter in the extension's options, and wait until it pairs
  rules                      print the rules the extension is enforcing now
  tabs | open URL | goto TAB URL | close TAB
  handoff TAB MESSAGE [--login | --until-gone SEL] [--until-url TEXT] [--timeout S]
                             give the tab to the user and wait (default ${HANDOFF_TIMEOUT_S}s). It comes back when they
                             click the extension icon, or by itself once SEL has shown and gone (--login: the password
                             field) or the URL contains TEXT. Navigation keeps the card and the WAIT badge
  handoff-wait TAB [--timeout S]     keep waiting on a handoff that is still with the user
  text TAB [--max N] | snapshot TAB | find TAB TEXT
                             read the page (text stops at ${TEXT_CHARS_MAX} characters unless --max); snapshot/find print "@N" refs
  fill TAB SEL|@N VALUE [SEL|@N VALUE ...]     text fields, checkboxes and radios (on/off); prints field names, never values
  upload TAB SEL|@N FILE...  put local files into a file input (needs the upload rules on; files only from upload folders)
  click TAB SEL|@N | type TAB SEL|@N TEXT |key TAB KEY | scroll TAB down|up|top|bottom|SEL
  wait TAB SEL|MS | eval TAB JS | resize TAB W H
  do TAB STEP -- STEP ...    run several steps in one call, e.g. do 12 click @3 -- type @4 "Ada" -- key Enter
  --snap                     after goto, click, type, fill, key, scroll or upload: print the page and its "@N" refs
  body TAB URL-PART          print what the newest request whose URL contains URL-PART returned
  frames TAB | frame-eval TAB FRAME JS   list a page's frames; run JS inside one
  console TAB [REGEX] | network TAB [REGEX]
  shot TAB FILE [--overlay] [--full]   saved at page size, at most ${SMALL_SCREENSHOT_EDGE_MAX}px wide; --full keeps screen resolution
  mark TAB [--title T] TARGET NOTE [TARGET NOTE ...] | mark TAB --clear
                             outline each target with a number, an arrow and a callout, listed in a corner panel.
                             TARGET is SEL, @N, text:WORDS or - (listed only); start NOTE with added: or removed:
                             to color it green or red
  baseline TAB [NAME]        record what the page looks like now (default name "${DEFAULT_BASELINE}")
  changes TAB [NAME] [--no-mark]   list what changed since the baseline and mark it on the page
  tour TAB [--title T] [--start N] [--timeout S] TARGET NOTE [TARGET NOTE ...]
                             walk the user through steps: spotlight each target with a card. Waits until they finish
                             or close it (default ${HANDOFF_TIMEOUT_S}s); clicking the target or Next moves on, page loads keep the tour`;

export function arg(args: string[], index: number, name: string): string {
  const value = args[index];
  if (value === undefined) {
    throw new Error(`missing ${name}\n${USAGE}`);
  }
  return value;
}

/**
 * Reads a whole number of zero or more.
 *
 * @throws Error naming `name` when `raw` is not one.
 */
export function wholeNumber(raw: string, name: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a whole number, got "${raw}"`);
  }
  return value;
}

export const intArg = (args: string[], index: number, name: string): number =>
  wholeNumber(arg(args, index, name), name);

const FLAG_VALUE_OFFSET = 1;
const FLAG_AND_VALUE = 2;

/**
 * Takes `name VALUE` out of a list of words, wherever it stands, so the words left are positional.
 *
 * @throws Error when the flag is the last word and has no value.
 * @example
 * takeFlag(["--title", "Setup", "@3", "Click"], "--title") // { value: "Setup", rest: ["@3", "Click"] }
 */
export function takeFlag(
  words: readonly string[],
  name: string,
): { value?: string; rest: string[] } {
  const at = words.indexOf(name);
  if (at < 0) {
    return { rest: [...words] };
  }
  const value = arg([...words], at + FLAG_VALUE_OFFSET, name);
  return { value, rest: words.toSpliced(at, FLAG_AND_VALUE) };
}
