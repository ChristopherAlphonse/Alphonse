import { HTTP } from "../../lib/errors.ts";
import { formatJson } from "../../lib/json.ts";
import type { Obj } from "../../lib/value.ts";
import { sha } from "./security.ts";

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

/**
 * JSON reply for a body the dashboard polls: carries a strong ETag of the body, and is a
 * bodiless 304 when `ifNoneMatch` already names it. `extra` headers ride on both, so a 304
 * still reports state that lives outside the body. Stays `no-store`: the client sends
 * `If-None-Match` itself and keeps the last body in memory, so board data never reaches disk.
 */
export function revalidatable(
  body: string,
  ifNoneMatch: string | null,
  extra: Headers = {},
): Response {
  const etag = `"${sha(body)}"`;
  if (ifNoneMatch === etag) {
    return new Response(null, {
      status: HTTP.notModified,
      headers: { "Cache-Control": "no-store", ETag: etag, ...extra },
    });
  }
  return jsonRes(HTTP.ok, body, { ...extra, ETag: etag });
}

export const forbidden = (): Response => jsonRes(HTTP.forbidden, EMPTY);
export const notFound = (): Response => jsonRes(HTTP.notFound, EMPTY);
export const badRequest = (): Response => jsonRes(HTTP.badRequest, EMPTY);
