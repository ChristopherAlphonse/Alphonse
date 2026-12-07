// Turns raw DevTools events into the console and network lines agents read back. Pure, so it is tested without a browser.
import { field, record, text, type Params } from "./util.ts";
import { EVENTS_KEPT, EVENT_LINES_PER_QUERY, REQUESTS_TRACKED_MAX } from "./config.ts";

export type EventKind = "console" | "net";
export type Line = { kind: EventKind; text: string };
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
        const rawArgs = field(params, "args");
        const args = Array.isArray(rawArgs) ? rawArgs.map(record) : [];
        const shown = args
          .map((a) => text(field(a, "value") ?? field(a, "description") ?? field(a, "type")))
          .join(" ");
        return { line: { kind: "console", text: `[${text(field(params, "type"))}] ${shown}` } };
      }
      case "Runtime.exceptionThrown": {
        const details = record(field(params, "exceptionDetails"));
        const description =
          field(record(field(details, "exception")), "description") ?? field(details, "text");
        return { line: { kind: "console", text: `[exception] ${text(description)}` } };
      }
      case "Log.entryAdded": {
        const entry = record(field(params, "entry"));
        return {
          line: {
            kind: "console",
            text: `[${text(field(entry, "level"))}] ${text(field(entry, "text"))} ${text(field(entry, "url"))}`.trimEnd(),
          },
        };
      }
      case "Browse.blocked":
        return { line: { kind: "console", text: `[blocked] ${text(field(params, "text"))}` } };
      case "Network.requestWillBeSent": {
        const request = record(field(params, "request"));
        this.remember(text(field(params, "requestId")), {
          method: text(field(request, "method")),
          url: text(field(request, "url")),
        });
        return {};
      }
      case "Network.responseReceived": {
        const request = this.take(text(field(params, "requestId")));
        const status = text(field(record(field(params, "response")), "status"));
        return request
          ? { line: { kind: "net", text: `${request.method} ${status} ${request.url}` } }
          : {};
      }
      case "Network.loadingFailed": {
        const request = this.take(text(field(params, "requestId")));
        const failure = text(field(params, "errorText"));
        return request
          ? { line: { kind: "net", text: `${request.method} FAILED(${failure}) ${request.url}` } }
          : {};
      }
      case "Page.javascriptDialogOpening": {
        const type = text(field(params, "type"));
        const accept = dialogAccepted(type);
        return {
          line: {
            kind: "console",
            text: `[dialog:${type}] ${text(field(params, "message"))} -> ${accept ? "accepted" : "dismissed"}`,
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
