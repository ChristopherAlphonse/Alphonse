import { readFileSync } from "node:fs";
import { BRIDGE_CALL_TIMEOUT_MS, BRIDGE_HOST, BRIDGE_PORT, TOKEN_FILE } from "../shared/config.ts";
import type { EventKind } from "../bridge/events.ts";
import { field, record } from "../shared/util.ts";

export type Send = <Result = unknown>(method: string, params?: object) => Promise<Result>;
export type EvalOutcome = {
  result: { value?: unknown };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
};

const OLD_EXTENSION = /^refused: (unknown op|\w+ does not take)/;
const RELOAD_EXTENSION =
  "The extension is older than this CLI: reload it on chrome://extensions, then run the command again";

let cachedToken: string | undefined;
const token = () => (cachedToken ??= readFileSync(TOKEN_FILE, "utf8"));
export const forgetToken = () => {
  cachedToken = undefined;
};

export async function bridgeCall<Result = unknown>(request: object): Promise<Result> {
  const response = await fetch(`${"http:"}//${BRIDGE_HOST}:${BRIDGE_PORT}/rpc`, {
    method: "POST",
    headers: { authorization: `Bearer ${token()}` },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(BRIDGE_CALL_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`bridge refused the request (${response.status}): ${await response.text()}`);
  }
  const body = record(await response.json());
  const error = field(body, "error");
  if (typeof error === "string") {
    throw new Error(OLD_EXTENSION.test(error) ? `${error}. ${RELOAD_EXTENSION}` : error);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the bridge is our own process, and each caller names the shape it expects
  return field(body, "result") as Result;
}

export const bridgeReady = () =>
  bridgeCall<{ ext: boolean; keyId?: string | null; version?: number }>({ op: "status" }).then(
    (status) => status,
    () => null,
  );

export const session = <Result>(
  tab: string,
  run: (send: Send) => Promise<Result>,
): Promise<Result> => run((method, params = {}) => bridgeCall({ op: "cdp", tab, method, params }));
export const cdp = <Result>(tab: string, method: string, params: object = {}) =>
  session(tab, (send) => send<Result>(method, params));

export function valueOf(outcome: EvalOutcome): unknown {
  const failure = outcome.exceptionDetails;
  if (failure) {
    throw new Error(failure.exception?.description ?? failure.text ?? "page script failed");
  }
  return outcome.result.value;
}

export const evaluateIn = async (send: Send, expression: string): Promise<unknown> =>
  valueOf(
    await send<EvalOutcome>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }),
  );
export const evaluate = (tab: string, expression: string) =>
  session(tab, (send) => evaluateIn(send, expression));

export const eventsFor = (tab: string, kinds: EventKind[], pattern?: string) =>
  bridgeCall<string>({ op: "events", tab, kinds, pattern });
