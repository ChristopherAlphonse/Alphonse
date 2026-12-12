import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const secrets = { session: "", code: "" };

const COOKIE = "alphonse-board";

export type Access = { hostOk: boolean; sessionOk: boolean; trusted: boolean };

export const sha = (bytes: string | Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");
export const eq = (left: string, right: string): boolean =>
  left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
export const token = (size: number): string => randomBytes(size).toString("base64url");

export const cookieName = (port: number): string => `${COOKIE}-${port}`;

/** hostOk and sessionOk guard pages and assets; trusted (plus the custom header) guards the API. */
export function accessOf(req: Request, port: number): Access {
  const hostOk = [`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.get("host") ?? "");
  const cookie = new Bun.CookieMap(req.headers.get("cookie") ?? "").get(cookieName(port)) ?? "";
  const sessionOk = Boolean(cookie && secrets.session) && eq(cookie, secrets.session);
  return {
    hostOk,
    sessionOk,
    trusted: hostOk && sessionOk && req.headers.get("x-alphonse") === "1",
  };
}
