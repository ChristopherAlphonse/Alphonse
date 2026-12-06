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
  if (!cond) {
    die(message, code);
  }
}

export function runMain(main: () => void): void {
  try {
    main();
  } catch (e) {
    if (!(e instanceof Refused)) {
      throw e;
    }
    process.stderr.write(`refused: ${e.message}\n`);
    process.exit(e.code);
  }
}
