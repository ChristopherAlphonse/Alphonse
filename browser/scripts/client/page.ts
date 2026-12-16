import { LABEL_FUNCTION } from "../../extension/describe.js";
import { CURSOR_GLIDE_MS, OVERLAY_FADE_DELAY_MS, SCROLL_PAGE_FRACTION } from "../shared/config.ts";

const BLUE = "#1a73e8";
const GLOW = "rgba(66,133,244,.55)";
const Z_INDEX_MAX = 2_147_483_647;
const OVERLAY_ID = "__browse_overlay";
const REF_ATTRIBUTE = "data-browse-ref";
const FADE_TRANSITION_MS = 400;
const RING_GAP_PX = 4;
const RING_SIDES = 2;
const HEX_RADIX = 16;
const UNICODE_ESCAPE_DIGITS = 4;

export const quote = (value: unknown): string =>
  JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(HEX_RADIX).padStart(UNICODE_ESCAPE_DIGITS, "0")}`,
  );

export const cssFor = (target: string): string =>
  /^@\d+$/.test(target) ? `[${REF_ATTRIBUTE}="${target.slice(1)}"]` : target;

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

export function fieldPairs(args: readonly string[]): [string, string][] {
  if (args.length === 0 || args.length % 2 !== 0) {
    throw new Error("fill takes TAB, then pairs of SEL|@N and VALUE: fill TAB @3 alice @4 on");
  }
  return args.flatMap((target, index) =>
    index % 2 === 0 ? [[target, args[index + 1] ?? ""] satisfies [string, string]] : [],
  );
}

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
  const sel = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[onclick],[contenteditable=""],[contenteditable=true]';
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
