// Turns raw DevTools events into the console and network lines agents read back. Pure, so it is tested without a browser.
import { EVENTS_KEPT, EVENT_LINES_PER_QUERY, REQUESTS_TRACKED_MAX } from "./config.ts";

export type EventKind = "console" | "net";
export type Line = { kind: EventKind; text: string };
type Params = Record<string, unknown>;

// Shapes are fixed by the DevTools protocol and by extension/background.js, which forwards only these methods.
type ConsoleCall = {
  type: string;
  args: { value?: unknown; description?: string; type: string }[];
};
type Thrown = { exceptionDetails: { text: string; exception?: { description?: string } } };
type LogEntry = { entry: { level: string; text: string; url?: string } };
type RequestSent = { requestId: string; request: { method: string; url: string } };
type ResponseGot = { requestId: string; response: { status: number } };
type LoadFailed = { requestId: string; errorText: string };
type Dialog = { type: string; message: string };
type Blocked = { text: string };

/** alert and beforeunload are accepted. confirm and prompt are dismissed: the safe answer to a question nobody asked. */
export const dialogAccepted = (type: string): boolean =>
  type === "alert" || type === "beforeunload";

export type Reaction = { line?: Line; dialogAnswer?: boolean };

/** Remembers the requests of one tab until their response arrives, so a response line can show its method and URL. */
export class Tracker {
  private readonly requests = new Map<string, { method: string; url: string }>();

  react(method: string, params: Params): Reaction {
    switch (method) {
      case "Runtime.consoleAPICalled": {
        const p = params as ConsoleCall;
        return {
          line: {
            kind: "console",
            text: `[${p.type}] ${p.args.map((a) => a.value ?? a.description ?? a.type).join(" ")}`,
          },
        };
      }
      case "Runtime.exceptionThrown": {
        const { exceptionDetails: d } = params as Thrown;
        return {
          line: { kind: "console", text: `[exception] ${d.exception?.description ?? d.text}` },
        };
      }
      case "Log.entryAdded": {
        const { entry } = params as LogEntry;
        return {
          line: {
            kind: "console",
            text: `[${entry.level}] ${entry.text} ${entry.url ?? ""}`.trimEnd(),
          },
        };
      }
      case "Browse.blocked":
        return { line: { kind: "console", text: `[blocked] ${(params as Blocked).text}` } };
      case "Network.requestWillBeSent": {
        const p = params as RequestSent;
        this.remember(p.requestId, p.request);
        return {};
      }
      case "Network.responseReceived": {
        const p = params as ResponseGot;
        const request = this.take(p.requestId);
        return request
          ? { line: { kind: "net", text: `${request.method} ${p.response.status} ${request.url}` } }
          : {};
      }
      case "Network.loadingFailed": {
        const p = params as LoadFailed;
        const request = this.take(p.requestId);
        return request
          ? {
              line: {
                kind: "net",
                text: `${request.method} FAILED(${p.errorText}) ${request.url}`,
              },
            }
          : {};
      }
      case "Page.javascriptDialogOpening": {
        const p = params as Dialog;
        const accept = dialogAccepted(p.type);
        return {
          line: {
            kind: "console",
            text: `[dialog:${p.type}] ${p.message} -> ${accept ? "accepted" : "dismissed"}`,
          },
          dialogAnswer: accept,
        };
      }
      default:
        return {};
    }
  }

  private remember(id: string, request: { method: string; url: string }): void {
    this.requests.set(id, request);
    if (this.requests.size > REQUESTS_TRACKED_MAX) {
      const oldest = this.requests.keys().next().value;
      if (oldest !== undefined) {
        this.requests.delete(oldest);
      }
    }
  }

  private take(id: string): { method: string; url: string } | undefined {
    const request = this.requests.get(id);
    this.requests.delete(id);
    return request;
  }
}

/** The most recent lines per tab, kept in memory and capped, so a long session cannot grow without limit. */
export class EventStore {
  private lines: { tab: string; line: Line }[] = [];

  add(tab: string, line: Line): void {
    this.lines.push({ tab, line });
    if (this.lines.length > EVENTS_KEPT * 2) {
      this.lines = this.lines.slice(-EVENTS_KEPT);
    }
  }

  query(tab: string, kinds: EventKind[], pattern?: string): string {
    const matcher = pattern ? new RegExp(pattern, "i") : null;
    const wanted = this.lines.filter(
      (l) =>
        l.tab === tab && kinds.includes(l.line.kind) && (!matcher || matcher.test(l.line.text)),
    );
    return wanted
      .slice(-EVENT_LINES_PER_QUERY)
      .map((l) => l.line.text)
      .join("\n");
  }
}
