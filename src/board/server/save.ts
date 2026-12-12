import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { HTTP } from "../../lib/errors.ts";
import type { Obj } from "../../lib/value.ts";
import { editAllowed } from "../../job/commands/notes.ts";
import { jobFile } from "./boards.ts";
import { EMPTY, jsonRes } from "./http.ts";
import { eq, sha, token } from "./security.ts";
import { str } from "./util.ts";

const TMP_SUFFIX_BYTES = 6;

/** Save an edited job file. `base` is the hash the editor loaded, so a file changed since then is refused. */
export function postSave(board: string, jid: string, body: Obj): Response {
  const path = jobFile(board, jid, str(body, "name"));
  const { text, base } = body;
  if (!path) {
    return jsonRes(HTTP.notFound, EMPTY);
  }
  if (typeof text !== "string" || typeof base !== "string") {
    return jsonRes(HTTP.badRequest, EMPTY);
  }
  try {
    const old = readFileSync(path);
    if (!eq(sha(old), base)) {
      return jsonRes(HTTP.conflict, { error: "changed" });
    }
    if (!editAllowed(old.toString("utf8"), text)) {
      return jsonRes(HTTP.unprocessable, { error: "guarded" });
    }
    const tmp = join(resolve(path, ".."), `.edit-${token(TMP_SUFFIX_BYTES)}`);
    writeFileSync(tmp, text);
    renameSync(tmp, path);
    return jsonRes(HTTP.ok, { base: sha(text) });
  } catch {
    return jsonRes(HTTP.serverError, EMPTY);
  }
}
