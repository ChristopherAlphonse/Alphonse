import {
  FINGERPRINT_ELEMENTS_MAX,
  FINGERPRINT_LABEL_CHARS_MAX,
  FINGERPRINT_TEXT_CHARS_MAX,
  SIZE_CHANGE_MIN_PX,
} from "../shared/config.ts";
import { field, record } from "../shared/util.ts";
import type { Mark, MarkKind } from "./marks.ts";
import { INTERACTIVE_SELECTOR, NO_TARGET, quote } from "./page.ts";

/** One element of a page fingerprint. `parent` is the index of the nearest recorded ancestor, or -1. */
export type ElementPrint = {
  key: string;
  path: string;
  parent: number;
  said: string;
  text: string;
  box: [number, number];
  style: string[];
};

/** What `baseline` saves and `changes` compares: the page's visible elements, their size and style. */
export type PagePrint = {
  url: string;
  width: number;
  truncated: boolean;
  elements: ElementPrint[];
};

/** One difference between two fingerprints. `ref` indexes the current page's element; a removed one has none. */
export type PageChange = { kind: MarkKind; said: string; ref?: number; details: string[] };

const FINGERPRINT_ATTRIBUTE = "data-browse-fp";

const STYLE_FIELDS = [
  ["color", "text color"],
  ["background-color", "background"],
  ["background-image", "background image"],
  ["font-size", "font size"],
  ["font-weight", "font weight"],
  ["font-family", "font"],
  ["font-style", "font style"],
  ["text-decoration-line", "text decoration"],
  ["text-transform", "text case"],
  ["letter-spacing", "letter spacing"],
  ["border-top-width", "border width"],
  ["border-top-style", "border style"],
  ["border-top-color", "border color"],
  ["border-radius", "corner radius"],
  ["box-shadow", "shadow"],
  ["opacity", "opacity"],
  ["padding", "padding"],
] as const;

type StyleName = (typeof STYLE_FIELDS)[number][1];

const INHERITED: ReadonlySet<StyleName> = new Set([
  "text color",
  "font size",
  "font weight",
  "font",
  "font style",
  "text case",
  "letter spacing",
]);
const BORDER_DETAILS: ReadonlySet<StyleName> = new Set(["border style", "border color"]);
const BORDER_WIDTH_INDEX = STYLE_FIELDS.findIndex(([, name]) => name === "border width");
const NO_PARENT = -1;
const VALUE_SHOWN_MAX = 60;
const TEXT_SHOWN_MAX = 50;
const HEX_RADIX = 16;
const HEX_DIGITS = 2;
const OPAQUE = 1;
const RGB = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/g;

/**
 * The page script that fingerprints the page. It records each visible element that a reviewer
 * would notice changing: controls, elements with their own text, media, elements with an id or a
 * test id, and elements with a background, border or shadow. It never reads what is typed into a
 * field. It tags each recorded element with {@link FINGERPRINT_ATTRIBUTE} so marks can find it.
 */
export const fingerprintScript = (): string => `(() => {
  const ATTR = ${quote(FINGERPRINT_ATTRIBUTE)};
  const MAX = ${FINGERPRINT_ELEMENTS_MAX};
  const PROPS = ${quote(STYLE_FIELDS.map(([css]) => css))};
  const SKIP = new Set(["script", "style", "noscript", "template", "head", "meta", "link", "title"]);
  const MEDIA = new Set(["img", "svg", "video", "canvas", "picture", "iframe", "input", "select", "textarea", "hr", "progress", "meter"]);
  const HOLDS_TYPING = new Set(["input", "textarea", "select"]);
  for (const old of document.querySelectorAll("[" + ATTR + "]")) old.removeAttribute(ATTR);
  const clip = (value, size) => String(value || "").trim().replace(/\\s+/g, " ").slice(0, size);
  const out = [], counts = new Map();
  let truncated = false;
  const walk = (e, path, parent) => {
    if (out.length >= MAX) { truncated = true; return; }
    const tag = e.tagName.toLowerCase();
    if (SKIP.has(tag) || String(e.id).startsWith("__browse")) return;
    const s = getComputedStyle(e);
    if (s.display === "none") return;
    const r = e.getBoundingClientRect();
    const visible = r.width > 0 && r.height > 0 && s.visibility !== "hidden";
    const own = HOLDS_TYPING.has(tag) ? "" : clip([...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join(" "), ${FINGERPRINT_TEXT_CHARS_MAX});
    const testid = e.getAttribute("data-testid") || e.getAttribute("data-test") || e.getAttribute("data-qa") || "";
    const styled = s.backgroundColor !== "rgba(0, 0, 0, 0)" || s.backgroundImage !== "none" || parseFloat(s.borderTopWidth) > 0 || s.boxShadow !== "none";
    const wanted = visible && (own || MEDIA.has(tag) || e.matches(${quote(INTERACTIVE_SELECTOR)}) || e.id || testid || styled);
    let index = parent;
    if (wanted) {
      const source = tag === "img" ? String(e.getAttribute("src") || "").split("?")[0].split("/").pop() : "";
      const label = clip(e.getAttribute("aria-label") || own || e.getAttribute("alt") || e.getAttribute("placeholder") || e.getAttribute("title") || e.getAttribute("name") || source, ${FINGERPRINT_LABEL_CHARS_MAX});
      const firstClass = typeof e.className === "string" ? e.className.trim().split(/\\s+/)[0] : "";
      const named = e.id ? "#" + e.id : firstClass ? "." + firstClass : "";
      const said = tag + named + (label ? ' "' + label + '"' : "");
      const identity = e.id || testid || label;
      const base = identity ? tag + (e.id ? "#" + e.id : "") + (testid ? "[" + testid + "]" : "") + (label ? ' "' + label + '"' : "") : "@" + path;
      const seen = (counts.get(base) || 0) + 1;
      counts.set(base, seen);
      index = out.length;
      e.setAttribute(ATTR, String(index));
      out.push({
        key: seen > 1 ? base + "~" + seen : base,
        path,
        parent,
        said,
        text: own,
        box: [Math.round(r.width), Math.round(r.height)],
        style: PROPS.map((p) => s.getPropertyValue(p)),
      });
    }
    if (tag === "svg") return;
    const seenTags = new Map();
    for (const child of e.children) {
      const childTag = child.tagName.toLowerCase();
      const nth = (seenTags.get(childTag) || 0) + 1;
      seenTags.set(childTag, nth);
      walk(child, path + ">" + childTag + nth, index);
    }
  };
  if (document.body) walk(document.body, "body", ${NO_PARENT});
  return { url: location.href, width: innerWidth, truncated, elements: out };
})()`;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => (typeof item === "string" ? item : "")) : [];

function elementFrom(value: unknown): ElementPrint | null {
  const source = record(value);
  const [key, path, parent, said, text, box] = ["key", "path", "parent", "said", "text", "box"].map(
    (name) => field(source, name),
  );
  const [width, height] = Array.isArray(box) ? box : [];
  const isWellFormed =
    typeof key === "string" &&
    typeof path === "string" &&
    typeof parent === "number" &&
    typeof said === "string" &&
    typeof width === "number" &&
    typeof height === "number";
  if (!isWellFormed) {
    return null;
  }
  return {
    key,
    path,
    parent,
    said,
    text: typeof text === "string" ? text : "",
    box: [width, height],
    style: strings(field(source, "style")),
  };
}

/**
 * Reads a fingerprint from the page script's answer or a saved baseline file.
 *
 * @throws Error when the value is not a fingerprint.
 */
export function pagePrintFrom(value: unknown): PagePrint {
  const source = record(value);
  const rawElements = field(source, "elements");
  const url = field(source, "url");
  const width = field(source, "width");
  const isWellFormed =
    typeof url === "string" && typeof width === "number" && Array.isArray(rawElements);
  if (!isWellFormed) {
    throw new Error("not a page fingerprint");
  }
  const elements = rawElements.map((element) => elementFrom(element));
  if (elements.some((element) => element === null)) {
    throw new Error("a page fingerprint holds an element it cannot read");
  }
  return {
    url,
    width,
    truncated: field(source, "truncated") === true,
    elements: elements.filter((element): element is ElementPrint => element !== null),
  };
}

const hex = (channel: string): string =>
  Number(channel).toString(HEX_RADIX).padStart(HEX_DIGITS, "0");

/**
 * Shows a computed style value the way a person reads it: `rgb(26, 115, 232)` as `#1a73e8`,
 * a fully transparent color as `transparent`, and long values cut short.
 */
export function shownValue(value: string): string {
  const colored = value.replace(
    RGB,
    (whole, red: string, green: string, blue: string, alpha?: string) => {
      if (alpha === undefined || Number(alpha) === OPAQUE) {
        return `#${hex(red)}${hex(green)}${hex(blue)}`;
      }
      return Number(alpha) === 0 ? "transparent" : whole;
    },
  );
  return colored.length > VALUE_SHOWN_MAX ? `${colored.slice(0, VALUE_SHOWN_MAX)}…` : colored;
}

const cut = (text: string): string =>
  text.length > TEXT_SHOWN_MAX ? `${text.slice(0, TEXT_SHOWN_MAX)}…` : text;

function matchElements(before: ElementPrint[], after: ElementPrint[]): Map<number, number> {
  const matched = new Map<number, number>();
  const byKey = new Map(before.map((element, index) => [element.key, index]));
  for (const [index, element] of after.entries()) {
    const found = byKey.get(element.key);
    if (found !== undefined) {
      matched.set(index, found);
      byKey.delete(element.key);
    }
  }
  const taken = new Set(matched.values());
  const byPath = new Map(
    before.flatMap((element, index) => (taken.has(index) ? [] : [[element.path, index] as const])),
  );
  for (const [index, element] of after.entries()) {
    const found = matched.has(index) ? undefined : byPath.get(element.path);
    if (found !== undefined) {
      matched.set(index, found);
      byPath.delete(element.path);
    }
  }
  return matched;
}

type StyleDiff = Map<StyleName, [string, string]>;

function styleDiff(before: ElementPrint, after: ElementPrint): StyleDiff {
  const hasNoBorder =
    parseFloat(before.style[BORDER_WIDTH_INDEX] ?? "0") === 0 &&
    parseFloat(after.style[BORDER_WIDTH_INDEX] ?? "0") === 0;
  const diff: StyleDiff = new Map();
  for (const [index, [, name]] of STYLE_FIELDS.entries()) {
    const [from = "", to = ""] = [before.style[index], after.style[index]];
    const isHiddenBorderDetail = hasNoBorder && BORDER_DETAILS.has(name);
    if (from !== to && !isHiddenBorderDetail) {
      diff.set(name, [from, to]);
    }
  }
  return diff;
}

function ancestors(elements: ElementPrint[], index: number): number[] {
  const chain: number[] = [];
  for (let at = elements[index]?.parent ?? NO_PARENT; at !== NO_PARENT;) {
    chain.push(at);
    at = elements[at]?.parent ?? NO_PARENT;
  }
  return chain;
}

type Candidate = PageChange & { anchor: number; sizeOnly: boolean };

function changedCandidates(
  before: PagePrint,
  after: PagePrint,
  matched: Map<number, number>,
): Candidate[] {
  const diffs = new Map<number, StyleDiff>();
  for (const [afterIndex, beforeIndex] of matched) {
    const [was, now] = [before.elements[beforeIndex], after.elements[afterIndex]];
    if (was && now) {
      diffs.set(afterIndex, styleDiff(was, now));
    }
  }
  const inheritedFrom = (index: number): StyleDiff | undefined => {
    const nearest = ancestors(after.elements, index).find((at) => diffs.has(at));
    return nearest === undefined ? undefined : diffs.get(nearest);
  };
  return [...matched].flatMap(([afterIndex, beforeIndex]) => {
    const [was, now] = [before.elements[beforeIndex], after.elements[afterIndex]];
    if (!was || !now) {
      return [];
    }
    const parentDiff = inheritedFrom(afterIndex);
    const style = [...(diffs.get(afterIndex) ?? new Map<StyleName, [string, string]>())]
      .filter(([name, [from, to]]) => {
        const passed = parentDiff?.get(name);
        const isInherited = INHERITED.has(name) && passed?.[0] === from && passed[1] === to;
        return !isInherited;
      })
      .map(([name, [from, to]]) => `${name} ${shownValue(from)} → ${shownValue(to)}`);
    const text = was.text === now.text ? [] : [`text "${cut(was.text)}" → "${cut(now.text)}"`];
    const [[oldWidth, oldHeight], [newWidth, newHeight]] = [was.box, now.box];
    const isResized =
      Math.abs(newWidth - oldWidth) >= SIZE_CHANGE_MIN_PX ||
      Math.abs(newHeight - oldHeight) >= SIZE_CHANGE_MIN_PX;
    const size = isResized ? [`size ${oldWidth}×${oldHeight} → ${newWidth}×${newHeight}`] : [];
    const details = [...text, ...style, ...size];
    if (details.length === 0) {
      return [];
    }
    const sizeOnly = text.length === 0 && style.length === 0;
    return [
      { kind: "changed", said: now.said, ref: afterIndex, details, anchor: afterIndex, sizeOnly },
    ];
  });
}

function addedCandidates(after: PagePrint, matched: Map<number, number>): Candidate[] {
  return after.elements.flatMap((element, index) => {
    const isTopmostAdded =
      !matched.has(index) && (element.parent === NO_PARENT || matched.has(element.parent));
    return isTopmostAdded
      ? [
          {
            kind: "added",
            said: element.said,
            ref: index,
            details: [],
            anchor: index,
            sizeOnly: false,
          },
        ]
      : [];
  });
}

function removedCandidates(before: PagePrint, matched: Map<number, number>): Candidate[] {
  const afterOf = new Map(
    [...matched].map(([afterIndex, beforeIndex]) => [beforeIndex, afterIndex]),
  );
  return before.elements.flatMap((element, index) => {
    const isTopmostRemoved =
      !afterOf.has(index) && (element.parent === NO_PARENT || afterOf.has(element.parent));
    if (!isTopmostRemoved) {
      return [];
    }
    const keptAncestor = [index, ...ancestors(before.elements, index)].find((at) =>
      afterOf.has(at),
    );
    const anchor =
      keptAncestor === undefined ? NO_PARENT : (afterOf.get(keptAncestor) ?? NO_PARENT);
    return [{ kind: "removed", said: element.said, details: [], anchor, sizeOnly: false }];
  });
}

/**
 * Compares two fingerprints and lists what a reviewer would see changed, in page order.
 * Elements are matched by tag, id, test id and label first, then by their place in the page,
 * so a button whose text changed still matches. To keep the list short it leaves out a style
 * a child only inherited from a changed parent, a size change explained by a change inside the
 * element, elements inside an added or removed element, and elements that only moved.
 *
 * @example
 * diffPages(mainBranch, pullRequest)
 * // [{ kind: "changed", said: 'button "Save"', ref: 12, details: ["background #e0e0e0 → #1a73e8"] }]
 */
export function diffPages(before: PagePrint, after: PagePrint): PageChange[] {
  const matched = matchElements(before.elements, after.elements);
  const candidates = [
    ...changedCandidates(before, after, matched),
    ...addedCandidates(after, matched),
    ...removedCandidates(before, matched),
  ];
  const explainsGrowth = (outer: Candidate) =>
    candidates.some(
      (inner) => inner !== outer && ancestors(after.elements, inner.anchor).includes(outer.anchor),
    ) || candidates.some((inner) => inner.kind === "removed" && inner.anchor === outer.anchor);
  return candidates
    .filter((candidate) => !(candidate.sizeOnly && explainsGrowth(candidate)))
    .sort((first, second) => first.anchor - second.anchor)
    .map(({ kind, said, ref, details }) => ({
      kind,
      said,
      details,
      ...(ref === undefined ? {} : { ref }),
    }));
}

/**
 * The mark that draws a change on the current page: the callout says what changed, the corner
 * list also names the element. A removed element is listed without an outline.
 */
export function markFor(change: PageChange): Mark {
  const target =
    change.ref === undefined ? NO_TARGET : `[${FINGERPRINT_ATTRIBUTE}="${change.ref}"]`;
  if (change.kind === "changed") {
    return { target, note: change.details.join("; "), kind: change.kind, subject: change.said };
  }
  return { target, note: change.said, kind: change.kind };
}

/** One line per change, numbered like the marks: `2 changed button "Save": background #eee → #1a73e8`. */
export const formatChange = (change: PageChange, index: number): string =>
  `${index + 1} ${change.kind} ${change.said}${change.details.length ? `: ${change.details.join("; ")}` : ""}`;
