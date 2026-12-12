import { forbidden, type Reply } from "./http.ts";
import { handleGet } from "./routes-get.ts";
import { handlePost } from "./routes-post.ts";
import { accessOf } from "./security.ts";
import type { Ctx } from "./types.ts";

export const lastRequest = { at: Date.now() };

export function handler(ctx: Ctx): (req: Request) => Reply {
  return (req) => {
    lastRequest.at = Date.now();
    const url = new URL(req.url);
    const access = accessOf(req, ctx.port);
    if (req.method === "GET") {
      return handleGet(ctx, url, access);
    }
    return req.method === "POST" && access.trusted
      ? handlePost(ctx, req, url.pathname)
      : forbidden();
  };
}
