/** Every process exit code, defined once. */
export const EXIT = { ok: 0, fail: 1, blocked: 2, interrupted: 130 } as const;

/** HTTP status codes the board server answers with. */
export const HTTP = {
  ok: 200,
  seeOther: 303,
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  tooLarge: 413,
  unprocessable: 422,
  serverError: 500,
} as const;

export class Refused extends Error {
  readonly code: number;
  constructor(message: string, code: number = EXIT.fail) {
    super(message);
    this.name = "Refused";
    this.code = code;
  }
}

export function die(message: string, code: number = EXIT.fail): never {
  throw new Refused(message, code);
}

export function need(cond: unknown, message: string, code: number = EXIT.fail): asserts cond {
  if (!cond) {
    die(message, code);
  }
}

export function runMain(main: () => void): void {
  try {
    main();
  } catch (error) {
    if (!(error instanceof Refused)) {
      throw error;
    }
    process.stderr.write(`refused: ${error.message}\n`);
    process.exit(error.code);
  }
}
