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
      /** Prompt tokens of the main agent's last request, without its output. */
      request?: number;
      /** Set when the CLI compacted the session, or may have: it can have lost the instructions. */
      compacted?: boolean;
    };

/*
 * The driver only adds Claude's shell allow-list. Kiro trusts a fixed tool list, and opencode
 * inherits the project's guard plugin, permissions and MCP policy.
 */
export type Driver = {
  args: (turn: Turn) => [string[], string | null];
  /** `lastRequest` is the `request` this chat's previous turn returned. */
  parse: (done: Done, turn: Pick<Turn, "session"> & { lastRequest?: number | undefined }) => Parsed;
  /**
   * How `Turn.system` reaches the CLI. A `flag` is outside the conversation, so it goes with every
   * turn. In a `message` every copy stays in the conversation, so `ask()` sends the long part once.
   */
  system: "flag" | "message";
  freshSession?: () => string;
};

export const MAX_QUESTION_CHARS = 4000;
export const ERROR_TAIL_CHARS = 500;
/** The one message a `system: "message"` CLI is sent: the instructions, then the question. */
export const chatMessage = ({ system, question }: Pick<Turn, "system" | "question">): string =>
  `${system}\n\nUser: ${question.slice(0, MAX_QUESTION_CHARS)}`;
export const tail = (text: string): string => text.slice(-ERROR_TAIL_CHARS);
