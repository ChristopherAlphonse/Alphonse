import { LABEL_FUNCTION, quoteForPage } from "../../extension/describe.js";
import { CURSOR_GLIDE_MS, OVERLAY_FADE_DELAY_MS, SCROLL_PAGE_FRACTION } from "../shared/config.ts";

export const BLUE = "#1a73e8";
const GLOW = "rgba(66,133,244,.55)";
export const Z_INDEX_MAX = 2_147_483_647;
const OVERLAY_ID = "__browse_overlay";
const REF_ATTRIBUTE = "data-browse-ref";
const FADE_TRANSITION_MS = 400;
const RING_GAP_PX = 4;
const RING_SIDES = 2;
const REF_PREFIX = "@";
const FIELD_PAIR_SIZE = 2;
const VALUE_AFTER_TARGET = 1;

export const quote: (value: unknown) => string = quoteForPage;

export const cssFor = (target: string): string =>
  /^@\d+$/.test(target) ? `[${REF_ATTRIBUTE}="${target.slice(REF_PREFIX.length)}"]` : target;

export const INTERACTIVE_SELECTOR =
  'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[onclick],[contenteditable=""],[contenteditable=true]';

export const NO_TARGET = "-";
const TEXT_TARGET_PREFIX = "text:";

/**
 * What a `mark` or `tour` target points at, in a form the page script can resolve:
 * a CSS selector (from `@N` or a selector), visible text (`text:Save`), or nothing (`-`).
 */
export type TargetSpec = { css?: string; text?: string };

/**
 * Turns a command-line target into a {@link TargetSpec}.
 *
 * @example
 * targetSpec("@3")         // { css: '[data-browse-ref="3"]' }
 * targetSpec("text:Save")  // { text: "Save" }
 * targetSpec("-")          // {}
 */
export function targetSpec(target: string): TargetSpec {
  if (target === NO_TARGET) {
    return {};
  }
  if (target.startsWith(TEXT_TARGET_PREFIX)) {
    return { text: target.slice(TEXT_TARGET_PREFIX.length) };
  }
  return { css: cssFor(target) };
}

/**
 * A page-side function that resolves a {@link TargetSpec} to an element, or null.
 * A text target prefers the smallest visible control whose name contains the text,
 * then the first visible text on the page that contains it. Case is ignored.
 */
export const FIND_TARGET_FUNCTION = `(spec) => {
  if (spec.css) {
    try { return document.querySelector(spec.css); } catch (error) { return null; }
  }
  if (!spec.text) return null;
  const want = spec.text.toLowerCase();
  const isVisible = (e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden";
  };
  const isOurs = (e) => !!e.closest('[id^="__browse"]');
  const named = (e) => String(e.getAttribute("aria-label") || e.innerText || e.title || e.placeholder || "").toLowerCase();
  const area = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height; };
  const controls = [...document.querySelectorAll(${quote(INTERACTIVE_SELECTOR)})]
    .filter((e) => !isOurs(e) && isVisible(e) && named(e).includes(want))
    .sort((a, b) => area(a) - area(b));
  if (controls.length) return controls[0];
  if (!document.body) return null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const owner = n.parentElement;
    if (owner && !isOurs(owner) && String(n.nodeValue).toLowerCase().includes(want) && isVisible(owner)) return owner;
  }
  return null;
}`;

export const elementOrThrow = (target: string): string =>
  `(() => { const e = document.querySelector(${quote(cssFor(target))}); if (!e) throw new Error(${quote(`no match for ${target}`)}); return e; })()`;

export const removeOverlay = (): string =>
  `document.getElementById(${quote(OVERLAY_ID)})?.remove()`;

const SCROLL_INTO_VIEW = '{ block: "center", behavior: "instant" }';

export const pointFor = (target: string): string => `(() => {
  const e = ${elementOrThrow(target)};
  e.scrollIntoView(${SCROLL_INTO_VIEW});
  const r = e.getBoundingClientRect();
  if (!r.width || !r.height) return { hidden: true };
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (!hit) return { x, y };
  const up = (n) => n.parentNode || n.host || null;
  for (let n = hit; n; n = up(n)) {
    if (n === e || (n.tagName === "LABEL" && n.control === e)) return { x, y };
  }
  if (hit.shadowRoot) {
    for (let n = e; n; n = up(n)) if (n === hit) return { x, y };
  }
  return { x, y, coveredBy: (${LABEL_FUNCTION})(hit) };
})()`;

export const focusAndSelect = (target: string): string =>
  `(() => { const e = ${elementOrThrow(target)}; e.focus(); if (e.select) e.select(); return 1; })()`;

export const TEXT_KINDS: ReadonlySet<string> = new Set([
  "text",
  "email",
  "password",
  "search",
  "tel",
  "url",
  "number",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
  "textarea",
  "contenteditable",
]);

/**
 * Groups `TARGET VALUE TARGET VALUE ...` words into pairs, keeping each word whole.
 *
 * @throws Error with `usage` when there are no words or an odd number of them.
 */
export function pairUp(args: readonly string[], usage: string): [string, string][] {
  const isPaired = args.length > 0 && args.length % FIELD_PAIR_SIZE === 0;
  if (!isPaired) {
    throw new Error(usage);
  }
  return args.flatMap((target, index) =>
    index % FIELD_PAIR_SIZE === 0
      ? [[target, args[index + VALUE_AFTER_TARGET] ?? ""] satisfies [string, string]]
      : [],
  );
}

export const fieldPairs = (args: readonly string[]): [string, string][] =>
  pairUp(args, "fill takes TAB, then pairs of SEL|@N and VALUE: fill TAB @3 alice @4 on");

export const wantsChecked = (value: string): boolean => /^(on|true|yes|1|checked)$/i.test(value);

export const fieldKind = (target: string): string =>
  `(() => { const e = ${elementOrThrow(target)}; if (e.isContentEditable) return "contenteditable"; const tag = e.tagName.toLowerCase(); if (tag !== "input") return tag; return (e.getAttribute("type") || "text").toLowerCase(); })()`;

export const isChecked = (target: string): string => `${elementOrThrow(target)}.checked === true`;

export const commitChange = (target: string): string =>
  `(() => { ${elementOrThrow(target)}.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()`;

const SCROLL_MOVES: Record<string, string> = {
  down: `scrollBy(0, innerHeight * ${SCROLL_PAGE_FRACTION})`,
  up: `scrollBy(0, -innerHeight * ${SCROLL_PAGE_FRACTION})`,
  top: "scrollTo(0, 0)",
  bottom: "scrollTo(0, document.body.scrollHeight)",
};

export const scrollTo = (to: string): string => {
  const move = Object.hasOwn(SCROLL_MOVES, to)
    ? `window.${SCROLL_MOVES[to]}`
    : `${elementOrThrow(to)}.scrollIntoView(${SCROLL_INTO_VIEW})`;
  return `${move}; Math.round(scrollY)`;
};

export const overlay = (agent: string, label: string, target?: string): string => `(() => {
  const ID = ${quote(OVERLAY_ID)};
  let o = document.getElementById(ID);
  if (!o) {
    o = document.createElement("div");
    o.id = ID;
    o.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:${Z_INDEX_MAX};box-shadow:inset 0 0 60px 8px ${GLOW};transition:opacity ${FADE_TRANSITION_MS}ms";
    const make = (id, css) => { const d = document.createElement("div"); d.id = id; d.style.cssText = css; return d; };
    const pill = make("__b_pill", "position:absolute;top:0;left:50%;transform:translateX(-50%);background:${BLUE};color:#fff;font:600 15px system-ui;padding:10px 22px;border-radius:0 0 14px 14px");
    const cur = make("__b_cur", "position:absolute;left:50%;top:60%;transition:left ${CURSOR_GLIDE_MS}ms ease,top ${CURSOR_GLIDE_MS}ms ease");
    const lbl = make("__b_lbl", "position:absolute;left:18px;top:26px;background:${BLUE};color:#fff;font:600 13px system-ui;padding:6px 12px;border-radius:12px;white-space:nowrap");
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", "26"); svg.setAttribute("height", "26"); svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", "M3 2l7 19 3-8 8-3z"); path.setAttribute("fill", "#fff"); path.setAttribute("stroke", "${BLUE}"); path.setAttribute("stroke-width", "2"); path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    cur.append(svg, lbl);
    const ring = make("__b_ring", "position:absolute;border:3px solid ${BLUE};border-radius:8px;box-shadow:0 0 0 4px rgba(26,115,232,.25);box-sizing:border-box;opacity:0;transition:all ${CURSOR_GLIDE_MS}ms ease");
    o.append(ring, pill, cur);
    document.documentElement.appendChild(o);
  }
  o.style.opacity = 1;
  o.querySelector("#__b_pill").textContent = ${quote(`${agent} is working here`)};
  o.querySelector("#__b_lbl").textContent = ${quote(label)};
  const e = ${target ? `document.querySelector(${quote(cssFor(target))})` : "null"};
  const ring = o.querySelector("#__b_ring");
  ring.style.opacity = 0;
  if (e) {
    e.scrollIntoView(${SCROLL_INTO_VIEW});
    const r = e.getBoundingClientRect(), c = o.querySelector("#__b_cur");
    c.style.left = r.left + r.width / 2 + "px"; c.style.top = r.top + r.height / 2 + "px";
    Object.assign(ring.style, { left: r.left - ${RING_GAP_PX} + "px", top: r.top - ${RING_GAP_PX} + "px", width: r.width + ${RING_GAP_PX * RING_SIDES} + "px", height: r.height + ${RING_GAP_PX * RING_SIDES} + "px", opacity: 1 });
  }
  clearTimeout(window.__b_t);
  window.__b_t = setTimeout(() => { o.style.opacity = 0; }, ${OVERLAY_FADE_DELAY_MS});
})()`;

export const snapshot = (filter: string): string => `(() => {
  const f = ${quote(filter.toLowerCase())};
  const sel = ${quote(INTERACTIVE_SELECTOR)};
  window.__b_n = window.__b_n || 0;
  const describe = ${LABEL_FUNCTION};
  return [...document.querySelectorAll(sel)].flatMap((e) => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === "hidden" || e.type === "hidden") {
      return [];
    }
    const said = describe(e);
    if (f && !(said + " " + (e.getAttribute("href") || "")).toLowerCase().includes(f)) {
      return [];
    }
    if (!e.hasAttribute("${REF_ATTRIBUTE}")) e.setAttribute("${REF_ATTRIBUTE}", ++window.__b_n);
    const n = e.getAttribute("${REF_ATTRIBUTE}");
    return ["@" + n + " " + said + (e.href ? " -> " + e.href : "")];
  }).join("\\n");
})()`;
