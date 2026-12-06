// `die` and `need` throw; the command's entry point turns a Refused into `refused: <msg>` on stderr and an exit code.
// Python `bin/job` exits 1 and `bin/tick` exits 2, so the code is the caller's choice.
export class Refused extends Error {
  readonly code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.name = "Refused";
    this.code = code;
  }
}

export function die(message: string, code = 1): never {
  throw new Refused(message, code);
}

export function need(cond: unknown, message: string, code = 1): asserts cond {
  if (!cond) die(message, code);
}

/** Run a command's main function: a Refused prints `refused: ...` and exits with its code; anything else is a crash. */
export function runMain(main: () => void): void {
  try {
    main();
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    process.stderr.write(`refused: ${e.message}\n`);
    process.exit(e.code);
  }
}
