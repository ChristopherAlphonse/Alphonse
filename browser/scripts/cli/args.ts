import { HANDOFF_TIMEOUT_S, SMALL_SCREENSHOT_EDGE_MAX, TEXT_CHARS_MAX } from "../shared/config.ts";

export const USAGE = `usage: browse.ts <command>
  launch                     start the bridge and report whether the extension in your real Chrome is connected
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
  shot TAB FILE [--overlay] [--full]   saved at page size, at most ${SMALL_SCREENSHOT_EDGE_MAX}px wide; --full keeps screen resolution`;

export function arg(args: string[], index: number, name: string): string {
  const value = args[index];
  if (value === undefined) {
    throw new Error(`missing ${name}\n${USAGE}`);
  }
  return value;
}

export function intArg(args: string[], index: number, name: string): number {
  const value = Number(arg(args, index, name));
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a whole number, got "${args[index]}"`);
  }
  return value;
}
