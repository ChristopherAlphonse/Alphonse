// Scripts that run inside the page. Each builder returns one expression for Runtime.evaluate.
// The extension screens every expression (see extension/policy.js), so keep them free of storage, cookie and download APIs.
import { CURSOR_GLIDE_MS, OVERLAY_FADE_DELAY_MS, SCROLL_PAGE_FRACTION } from "./config.ts";

const BLUE = "#1a73e8";
const GLOW = "rgba(66,133,244,.55)";
const Z_INDEX_MAX = 2_147_483_647;
const OVERLAY_ID = "__browse_overlay";
const REF_ATTRIBUTE = "data-browse-ref";
const FADE_TRANSITION_MS = 400;
const LABEL_LENGTH_MAX = 70;

const quote = JSON.stringify;

/** "@3" is a ref handed out by `snapshot` or `find`. Anything else is a CSS selector. */
export const cssFor = (target: string): string =>
  /^@\d+$/.test(target) ? `[${REF_ATTRIBUTE}="${target.slice(1)}"]` : target;

export const elementOrThrow = (target: string): string =>
  `(() => { const e = document.querySelector(${quote(cssFor(target))}); if (!e) throw new Error("no match for ${target.replace(/"/g, "'")}"); return e; })()`;

export const removeOverlay = (): string =>
  `document.getElementById(${quote(OVERLAY_ID)})?.remove()`;

export const centerOf = (target: string): string =>
  `(() => { const e = ${elementOrThrow(target)}; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`;

export const focusAndSelect = (target: string): string =>
  `(() => { const e = ${elementOrThrow(target)}; e.focus(); if (e.select) e.select(); return 1; })()`;

const SCROLL_MOVES: Record<string, string> = {
  down: `scrollBy(0, innerHeight * ${SCROLL_PAGE_FRACTION})`,
  up: `scrollBy(0, -innerHeight * ${SCROLL_PAGE_FRACTION})`,
  top: "scrollTo(0, 0)",
  bottom: "scrollTo(0, document.body.scrollHeight)",
};

/** Scrolls by a named move or to a selector, and returns the new vertical offset. */
export const scrollTo = (to: string): string => {
  const move = Object.hasOwn(SCROLL_MOVES, to)
    ? `window.${SCROLL_MOVES[to]}`
    : `${elementOrThrow(to)}.scrollIntoView({ block: "center" })`;
  return `${move}; Math.round(scrollY)`;
};

/** Glow border, a pill naming the agent, and a labelled cursor that glides to the target. Fades after the last command. */
export const overlay = (agent: string, label: string, target?: string): string => `(() => {
  const ID = ${quote(OVERLAY_ID)};
  let o = document.getElementById(ID);
  if (!o) {
    o = document.createElement("div");
    o.id = ID;
    o.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:${Z_INDEX_MAX};box-shadow:inset 0 0 60px 8px ${GLOW};transition:opacity ${FADE_TRANSITION_MS}ms";
    o.innerHTML = '<div id="__b_pill"></div><div id="__b_cur"><svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l7 19 3-8 8-3z" fill="#fff" stroke="${BLUE}" stroke-width="2" stroke-linejoin="round"/></svg><div id="__b_lbl"></div></div>';
    o.querySelector("#__b_pill").style.cssText = "position:absolute;top:0;left:50%;transform:translateX(-50%);background:${BLUE};color:#fff;font:600 15px system-ui;padding:10px 22px;border-radius:0 0 14px 14px";
    o.querySelector("#__b_cur").style.cssText = "position:absolute;left:50%;top:60%;transition:left ${CURSOR_GLIDE_MS}ms ease,top ${CURSOR_GLIDE_MS}ms ease";
    o.querySelector("#__b_lbl").style.cssText = "position:absolute;left:18px;top:26px;background:${BLUE};color:#fff;font:600 13px system-ui;padding:6px 12px;border-radius:12px;white-space:nowrap";
    document.documentElement.appendChild(o);
  }
  o.style.opacity = 1;
  o.querySelector("#__b_pill").textContent = ${quote(`${agent} is working here`)};
  o.querySelector("#__b_lbl").textContent = ${quote(label)};
  const e = ${target ? `document.querySelector(${quote(cssFor(target))})` : "null"};
  if (e) { e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(), c = o.querySelector("#__b_cur"); c.style.left = r.left + r.width / 2 + "px"; c.style.top = r.top + r.height / 2 + "px"; }
  clearTimeout(window.__b_t);
  window.__b_t = setTimeout(() => { o.style.opacity = 0; }, ${OVERLAY_FADE_DELAY_MS});
})()`;

/** Visible interactive elements, each stamped with a stable ref so later commands can say "@N". `filter` keeps matches only. */
export const snapshot = (filter: string): string => `(() => {
  const f = ${quote(filter.toLowerCase())};
  const sel = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[onclick],[contenteditable=""],[contenteditable=true]';
  window.__b_n = window.__b_n || 0;
  return [...document.querySelectorAll(sel)].flatMap((e) => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === "hidden" || e.type === "hidden") return [];
    const label = (e.getAttribute("aria-label") || e.innerText || e.placeholder || e.value || e.title || e.name || "").trim().replace(/\\s+/g, " ").slice(0, ${LABEL_LENGTH_MAX});
    if (f && !(label + " " + (e.getAttribute("href") || "")).toLowerCase().includes(f)) return [];
    if (!e.hasAttribute("${REF_ATTRIBUTE}")) e.setAttribute("${REF_ATTRIBUTE}", ++window.__b_n);
    const n = e.getAttribute("${REF_ATTRIBUTE}");
    const kind = e.tagName.toLowerCase() + (e.type && e.tagName === "INPUT" ? "[" + e.type + "]" : "") + (e.disabled ? "(disabled)" : "");
    return ["@" + n + " " + kind + ' "' + label + '"' + (e.href ? " -> " + e.href : "")];
  }).join("\\n");
})()`;
