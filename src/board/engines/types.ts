export type Done = { code: number; out: string; err: string };

export type Turn = {
  exe: string;
  me: string;
  system: string;
  question: string;
  session: string;
  model: string;
  effort: string;
  review: boolean;
};

export type Parsed =
  | { error: string }
  | { answer: string; session: string; reported?: number; counted?: string; model?: string };

/** A chat turn's command line and how to read its output. Only claude can limit the shell commands; the others run with the user's own tools. */
export type Driver = {
  args: (turn: Turn) => [string[], string | null];
  parse: (done: Done, state: { session: string; seed: string }) => Parsed;
  storedSession?: () => string;
  freshSession?: () => string;
};

export const MAX_QUESTION_CHARS = 4000;
export const ERROR_TAIL_CHARS = 500;
export const tail = (text: string): string => text.slice(-ERROR_TAIL_CHARS);
