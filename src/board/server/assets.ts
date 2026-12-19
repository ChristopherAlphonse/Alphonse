import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { HTTP } from "../../lib/errors.ts";
import { DASH_DIR, DIST_DIR } from "./dashboard.ts";
import { MERMAID_BUNDLE } from "./dashboard-hash.ts";
import { forbidden, HTML, JS, notFound, send } from "./http.ts";
import type { Access } from "./security.ts";
import { own } from "./util.ts";

export const STATIC_PREFIX = "/static/";
export const FRAME_PREFIX = "/frame/";
const MAX_LIBRARY_BYTES = 20_000_000;
const SCRIPT_NAME = /^[a-z0-9][a-z0-9-]*\.js$/;
const STYLE_NAME = /^styles\/[a-z0-9][a-z0-9-]*\.css$/;
// Mermaid's SVG needs inline styles.
const FRAME_CSP =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox allow-scripts";
const FRAME_HEADERS = { "Content-Security-Policy": FRAME_CSP, "X-Frame-Options": "SAMEORIGIN" };
const FRAME_FILES: Record<string, { dir: string; type: string }> = {
  "mermaid.html": { dir: DASH_DIR, type: HTML },
  "mermaid-frame.js": { dir: DIST_DIR, type: JS },
};

function usableLibrary(rawPath: string): string | null {
  try {
    const full = resolve(rawPath.replace(/^~(?=$|\/)/, process.env["HOME"] ?? "~"));
    const info = statSync(full);
    const isUsableLibrary = full.endsWith(".js") && info.isFile() && info.size <= MAX_LIBRARY_BYTES;
    return isUsableLibrary ? full : null;
  } catch {
    return null;
  }
}

/**
 * Path of the Mermaid script the diagram frame loads, or `null` when none is usable.
 *
 * A usable `ALPHONSE_MERMAID` file wins, so a user can run their own build. Otherwise
 * the copy bundled in `dashboard/dist/` is used, so diagrams draw with no setup.
 */
export function mermaidLibrary(): string | null {
  const overridePath = process.env["ALPHONSE_MERMAID"] ?? "";
  const override = overridePath ? usableLibrary(overridePath) : null;
  return override ?? usableLibrary(join(DIST_DIR, MERMAID_BUNDLE));
}

export function serveStatic(name: string, access: Access): Response {
  const isSignedIn = access.hostOk && access.sessionOk;
  if (!isSignedIn) {
    return forbidden();
  }
  const style = join(DASH_DIR, name);
  if (STYLE_NAME.test(name) && existsSync(style)) {
    return send(HTTP.ok, readFileSync(style), "text/css");
  }
  const script = join(DIST_DIR, name);
  return SCRIPT_NAME.test(name) && existsSync(script)
    ? send(HTTP.ok, readFileSync(script), JS)
    : forbidden();
}

// No cookie in the sandboxed frame, so only the Host check guards these; none holds anything private.
export function serveFrame(name: string, access: Access): Response {
  if (!access.hostOk) {
    return forbidden();
  }
  if (name === "mermaid.js") {
    const lib = mermaidLibrary();
    return lib ? send(HTTP.ok, readFileSync(lib), JS, FRAME_HEADERS) : notFound();
  }
  const file = own(FRAME_FILES, name);
  return file
    ? send(HTTP.ok, readFileSync(join(file.dir, name)), file.type, FRAME_HEADERS)
    : notFound();
}
