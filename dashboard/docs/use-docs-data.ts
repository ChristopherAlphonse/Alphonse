import { useEffect, useState } from "react";
import { isRecord, request } from "@/store/payloads.ts";

export type DocEntry = { name: string; title: string };
export type DocPage = DocEntry & { text: string };
export type PageLoad = { page: DocPage | null; failed: boolean };

const isEntry = (value: unknown): value is DocEntry =>
  isRecord(value) && typeof value["name"] === "string" && typeof value["title"] === "string";

/** Keeps only well-formed `{name, title}` rows from `/api/docs`. */
export const parseDocList = (value: unknown): DocEntry[] =>
  Array.isArray(value) ? value.filter(isEntry) : [];

/** Reads `/api/doc`'s answer, or null when it is not a page. */
export function parseDocPage(value: unknown): DocPage | null {
  if (!isRecord(value)) {
    return null;
  }
  const { name, title, text } = value;
  const isPage = typeof name === "string" && typeof title === "string" && typeof text === "string";
  return isPage ? { name, title, text } : null;
}

async function fetchJson(path: string): Promise<unknown> {
  try {
    const response = await request(path);
    return response.ok ? ((await response.json()) as unknown) : null;
  } catch {
    return null;
  }
}

/** Loads the page list once the view opens, and the named page whenever it changes. */
export function useDocsData(open: boolean, doc: string): { list: DocEntry[]; load: PageLoad } {
  const [list, setList] = useState<DocEntry[]>([]);
  const [load, setLoad] = useState<PageLoad>({ page: null, failed: false });
  const needsList = open && list.length === 0;
  useEffect(() => {
    let live = true;
    const fetchList = async () => {
      const value = needsList ? await fetchJson("/api/docs") : null;
      if (live && needsList) {
        setList(parseDocList(value));
      }
    };
    void fetchList();
    return () => {
      live = false;
    };
  }, [needsList]);
  useEffect(() => {
    let live = true;
    const fetchPage = async () => {
      const value = open ? await fetchJson(`/api/doc?name=${encodeURIComponent(doc)}`) : null;
      if (live && open) {
        const page = parseDocPage(value);
        setLoad({ page, failed: page === null });
      }
    };
    void fetchPage();
    return () => {
      live = false;
    };
  }, [open, doc]);
  return { list, load };
}
