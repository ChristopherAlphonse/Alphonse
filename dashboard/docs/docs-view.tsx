import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { docs, useDocs } from "@/docs/store.ts";
import { paintDoc, type OutlineItem } from "@/docs/paint.ts";
import { useDocsData, type DocEntry } from "@/docs/use-docs-data.ts";

const SPY_MARGIN = "0px 0px -70% 0px";

function useActiveHeading(article: HTMLElement | null, outline: OutlineItem[]): string {
  const [active, setActive] = useState("");
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries.find((entry) => entry.isIntersecting);
        if (first) {
          setActive(first.target.id);
        }
      },
      { root: article?.closest("#docs") ?? null, rootMargin: SPY_MARGIN },
    );
    const headings = outline
      .map(({ id }) => document.getElementById(id))
      .filter((heading): heading is HTMLElement => heading !== null);
    for (const heading of headings) {
      observer.observe(heading);
    }
    return () => observer.disconnect();
  }, [article, outline]);
  return active;
}

function PageList({ list, current }: { list: DocEntry[]; current: string }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = list.filter(
    (entry) => !needle || entry.title.toLowerCase().includes(needle) || entry.name.includes(needle),
  );
  return (
    <nav className="docs-nav" aria-label="Docs pages">
      <div className="docs-nav-head">Docs</div>
      <input
        className="docs-search"
        type="search"
        placeholder="Filter pages"
        aria-label="Filter pages"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul>
        {shown.map((entry) => (
          <li key={entry.name}>
            <button
              type="button"
              className={entry.name === current ? "on" : ""}
              title={`docs/${entry.name}.md`}
              aria-current={entry.name === current ? "page" : undefined}
              onClick={() => docs.show({ doc: entry.name })}
            >
              {entry.title}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Outline({
  outline,
  active,
  doc,
}: {
  outline: OutlineItem[];
  active: string;
  doc: string;
}) {
  return (
    <aside className="docs-toc" aria-label="On this page">
      {outline.length > 0 && <div className="docs-toc-head">On this page</div>}
      <ul>
        {outline.map((item) => (
          <li key={item.id} className={`lv${item.level}`}>
            <button
              type="button"
              className={item.id === active ? "on" : ""}
              onClick={() => docs.show({ doc, section: item.id })}
            >
              {item.text}
            </button>
          </li>
        ))}
      </ul>
      <p className="docs-ask-hint">
        Questions about this page? Ask Alphonse Bot in the chat bar: it reads the page you have
        open.
      </p>
    </aside>
  );
}

export function DocsView() {
  const { open, doc, section } = useDocs();
  const { list, load } = useDocsData(open, doc);
  const articleRef = useRef<HTMLElement | null>(null);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [paintedName, setPaintedName] = useState("");
  const known = useMemo(() => list.map((entry) => entry.name), [list]);
  const active = useActiveHeading(articleRef.current, outline);

  useEffect(() => {
    document.body.classList.toggle("docs-open", open);
  }, [open]);

  useLayoutEffect(() => {
    const article = articleRef.current;
    if (!article || !load.page) {
      return;
    }
    setOutline(paintDoc(article, load.page.text, load.page.name, known));
    setPaintedName(load.page.name);
  }, [load.page, known]);

  useEffect(() => {
    if (!open || paintedName !== doc) {
      return;
    }
    const target = section ? document.getElementById(section) : null;
    if (target) {
      target.scrollIntoView({ block: "start" });
    } else if (!section) {
      articleRef.current?.closest("#docs")?.scrollTo({ top: 0 });
    }
  }, [open, doc, section, paintedName]);

  const followLink = (event: MouseEvent<HTMLElement>) => {
    const link = event.target instanceof Element ? event.target.closest("a[data-doc]") : null;
    if (!(link instanceof HTMLAnchorElement)) {
      return;
    }
    event.preventDefault();
    docs.show({ doc: link.dataset["doc"] ?? doc, section: link.dataset["section"] ?? "" });
  };

  return (
    <div className="docs-shell">
      <PageList list={list} current={doc} />
      <div className="docs-main">
        {load.failed && <p className="docs-missing">This page is not in the docs folder.</p>}
        <article className="docs-article" ref={articleRef} onClick={followLink} />
      </div>
      <Outline outline={outline} active={active} doc={doc} />
    </div>
  );
}
