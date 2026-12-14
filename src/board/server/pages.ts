import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { HTTP } from "../../lib/errors.ts";
import { ROOT } from "../../job/state.ts";
import { DASH_DIR, rebuildDashboard } from "./dashboard.ts";
import { forbidden, HTML, send } from "./http.ts";
import { STALE_META, TO_ROOT } from "./markup.ts";
import { cookieName, eq, secrets, type Access } from "./security.ts";
import type { Ctx } from "./types.ts";
import { esc } from "./util.ts";

export function servePage(ctx: Ctx, query: URLSearchParams, access: Access): Response {
  if (!access.hostOk) {
    return forbidden();
  }
  const given = query.get("c") ?? "";
  // The page moves itself to "/", not a 303: a redirect from a link opened by a script or a
  // DevTools-driven browser counts as cross-site, so Chrome would hold back the SameSite=Strict cookie.
  if (given && secrets.code && eq(given, secrets.code)) {
    return send(HTTP.ok, TO_ROOT, HTML, {
      "Set-Cookie": `${cookieName(ctx.port)}=${secrets.session}; HttpOnly; SameSite=Strict; Path=/`,
    });
  }
  if (!access.sessionOk) {
    return forbidden();
  }
  if (query.has("c")) {
    return send(HTTP.ok, TO_ROOT, HTML);
  }
  // Before the page, so its script tag loads the current bundle: the first jobs poll takes its
  // stamp as the baseline and would never reload a page that started on a stale one.
  rebuildDashboard();
  const name = esc(basename(ROOT));
  const page = readFileSync(join(DASH_DIR, "index.html"), "utf8")
    .replace("<title>Alphonse</title>", () => `<title>${name}</title>`)
    .replace("<b>Alphonse</b>", () => `<b>${name}</b>`);
  const meta = '<span id="meta">connecting</span>';
  return send(HTTP.ok, ctx.stale() ? page.replace(meta, () => STALE_META) : page, HTML);
}
