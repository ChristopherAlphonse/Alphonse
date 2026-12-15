import { HANDOFF_TIMEOUT_S } from "../shared/config.ts";

export const USAGE = `usage: browse.ts <command>
  launch                     start the bridge and report whether the extension in your real Chrome is connected
  pair [--revoke]            print a one-time code to enter in the extension's options, and wait until it pairs
  rules                      print the rules the extension is enforcing now
  tabs | open URL | goto TAB URL | close TAB
  handoff TAB MESSAGE [--timeout S]   show MESSAGE, wait until the user clicks the extension icon (default ${HANDOFF_TIMEOUT_S}s)
  text TAB | snapshot TAB | find TAB TEXT      read page; snapshot/find print clickable "@N" refs
  fill TAB SEL|@N VALUE [SEL|@N VALUE ...]     text fields, checkboxes and radios (on/off); prints field names, never values
  upload TAB SEL|@N FILE...  put local files into a file input (needs the upload rules on; files only from upload folders)
  click TAB SEL|@N | type TAB SEL|@N TEXT |key TAB KEY | scroll TAB down|up|top|bottom|SEL
  wait TAB SEL|MS | eval TAB JS | resize TAB W H
  body TAB URL-PART          print what the newest request whose URL contains URL-PART returned
  frames TAB | frame-eval TAB FRAME JS   list a page's frames; run JS inside one
  console TAB [REGEX] | network TAB [REGEX] | shot TAB FILE [--overlay]`;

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
