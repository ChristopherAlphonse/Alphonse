export type Done = { code: number; out: string; err: string };

export type Turn = {
  exe: string;
  system: string;
  question: string;
  session: string;
  model: string;
  effort: string;
};

export type Parsed = { error: string } | { answer: string; session: string; counted: string };

export const MAX_QUESTION_CHARS = 4000;
const ERROR_TAIL_CHARS = 500;
export const tail = (text: string): string => text.slice(-ERROR_TAIL_CHARS);
