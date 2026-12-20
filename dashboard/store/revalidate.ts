import { request } from "@/store/payloads.ts";

const NOT_MODIFIED = 304;

type Cached = { etag: string; text: string };

const cachedByPath = new Map<string, Cached>();

/**
 * GETs `path`, sending the ETag of the last body it returned as `If-None-Match`. A 304 answer
 * returns that remembered body, so callers always get the full text while unchanged data
 * crosses the wire as an empty response. The memory lives in this module, not the browser
 * cache, so the server's `no-store` still keeps board data off disk.
 *
 * Throws when the server answers anything but 200 or a 304 it can be matched to.
 */
export async function fetchRevalidated(
  path: string,
): Promise<{ response: Response; text: string }> {
  const cached = cachedByPath.get(path);
  const response = await request(path, cached ? { etag: cached.etag } : {});
  if (response.status === NOT_MODIFIED && cached) {
    return { response, text: cached.text };
  }
  if (!response.ok) {
    throw new Error(`${path}: status ${response.status}`);
  }
  const text = await response.text();
  const etag = response.headers.get("ETag");
  if (etag) {
    cachedByPath.set(path, { etag, text });
  } else {
    cachedByPath.delete(path);
  }
  return { response, text };
}
