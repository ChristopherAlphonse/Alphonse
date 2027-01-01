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
  | {
      error: string;
      /**
       * Set when resuming the same session would fail again. `ask()` then tells the browser to drop
       * the session, so the next message starts a new chat.
       */
      dropSession?: boolean;
    }
  | {
      answer: string;
      session: string;
      /**
       * Tokens in the main agent's last request of the turn: the conversation's size now, never a
       * sum over requests. Leave it out when the CLI does not say, and `ask()` estimates instead.
       */
      reported?: number;
      counted?: string;
      model?: string;
    };

/*
 * The driver only adds Claude's shell allow-list. Kiro trusts a fixed tool list, and opencode
 * inherits the project's guard plugin, permissions and MCP policy.
 */
export type Driver = {
  args: (turn: Turn) => [string[], string | null];
  parse: (done: Done, turn: Pick<Turn, "session">) => Parsed;
  freshSession?: () => string;
};

export const MAX_QUESTION_CHARS = 4000;
export const ERROR_TAIL_CHARS = 500;
export const tail = (text: string): string => text.slice(-ERROR_TAIL_CHARS);
