import { HTTP } from "../../lib/errors.ts";
import { formatJson } from "../../lib/json.ts";
import type { Obj } from "../../lib/value.ts";

export const HTML = "text/html; charset=utf-8";
export const JS = "text/javascript";
export const EMPTY = "{}";
const JSON_TYPE = "application/json";
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export type Reply = Response | Promise<Response>;
type Headers = Record<string, string>;

export function send(
  code: number,
  body: string | Uint8Array,
  ctype = JSON_TYPE,
  extra: Headers = {},
): Response {
  const headers: Headers = {
    "Content-Type": ctype,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    ...extra,
  };
  if (ctype.startsWith("text/html") && !("Content-Security-Policy" in headers)) {
    headers["Content-Security-Policy"] = CSP;
  }
  return new Response(body, { status: code, headers });
}

export const jsonRes = (code: number, body: Obj | string, extra: Headers = {}): Response =>
  send(code, typeof body === "string" ? body : formatJson(body), JSON_TYPE, extra);

export const forbidden = (): Response => jsonRes(HTTP.forbidden, EMPTY);
export const notFound = (): Response => jsonRes(HTTP.notFound, EMPTY);
export const badRequest = (): Response => jsonRes(HTTP.badRequest, EMPTY);
