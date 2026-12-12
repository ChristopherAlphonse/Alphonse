import { CURSOR_GLIDE_MS, OVERLAY_FADE_DELAY_MS, SCROLL_PAGE_FRACTION } from "../shared/config.ts";

const BLUE = "#1a73e8";
const GLOW = "rgba(66,133,244,.55)";
const Z_INDEX_MAX = 2_147_483_647;
const OVERLAY_ID = "__browse_overlay";
const REF_ATTRIBUTE = "data-browse-ref";
const FADE_TRANSITION_MS = 400;
const LABEL_LENGTH_MAX = 70;
const HEX_RADIX = 16;
const UNICODE_ESCAPE_DIGITS = 4;

// JSON.stringify leaves "<", ">" and U+2028/9 raw, which are unsafe if the code is ever embedded in HTML or older engines.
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

export const centerOf = (target: string): string =>
  `(() => { const e = ${elementOrThrow(target)}; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`;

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

/** `SEL|@N VALUE` pairs, as separate arguments so a selector may contain "=" or spaces. */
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

// Typing fires input events; many forms only save on change, which a real user's leaving the field would fire.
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
    : `${elementOrThrow(to)}.scrollIntoView({ block: "center" })`;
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
    o.append(pill, cur);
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

const HANDOFF_ID = "__browse_handoff";

/** Tells the user what to do. Only a toolbar click continues: a page can remove or fake this card, never finish the handoff. */
export const handoffCard = (agent: string, message: string): string => `(() => {
  document.getElementById(${quote(HANDOFF_ID)})?.remove();
  const card = document.createElement("div");
  card.id = ${quote(HANDOFF_ID)};
  card.style.cssText = "position:fixed;right:20px;bottom:20px;max-width:340px;z-index:${Z_INDEX_MAX};background:#fff;color:#202124;border:2px solid ${BLUE};border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.25);padding:14px 16px;font:14px/1.4 system-ui";
  const line = (text, css) => { const d = document.createElement("div"); d.textContent = text; d.style.cssText = css; card.append(d); };
  line(${quote(`Your turn: ${agent} is waiting`)}, "font-weight:600;color:${BLUE};margin-bottom:6px");
  line(${quote(message)}, "margin-bottom:8px");
  line("Site: " + location.host, "color:#5f6368;font-size:12px;margin-bottom:8px");
  line("When you are done, click the Alphonse bridge icon in the toolbar.", "font-weight:600");
  document.documentElement.appendChild(card);
  return 1;
})()`;

export const removeHandoffCard = (): string =>
  `document.getElementById(${quote(HANDOFF_ID)})?.remove()`;

export const snapshot = (filter: string): string => `(() => {
  const f = ${quote(filter.toLowerCase())};
  const sel = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[onclick],[contenteditable=""],[contenteditable=true]';
  window.__b_n = window.__b_n || 0;
  return [...document.querySelectorAll(sel)].flatMap((e) => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === "hidden" || e.type === "hidden") {
      return [];
    }
    const label = (e.getAttribute("aria-label") || e.innerText || e.placeholder || e.value || e.title || e.name || "").trim().replace(/\\s+/g, " ").slice(0, ${LABEL_LENGTH_MAX});
    if (f && !(label + " " + (e.getAttribute("href") || "")).toLowerCase().includes(f)) {
      return [];
    }
    if (!e.hasAttribute("${REF_ATTRIBUTE}")) e.setAttribute("${REF_ATTRIBUTE}", ++window.__b_n);
    const n = e.getAttribute("${REF_ATTRIBUTE}");
    const kind = e.tagName.toLowerCase() + (e.type && e.tagName === "INPUT" ? "[" + e.type + "]" : "") + (e.disabled ? "(disabled)" : "");
    return ["@" + n + " " + kind + ' "' + label + '"' + (e.href ? " -> " + e.href : "")];
  }).join("\\n");
})()`;
