import {
  MARK_NOTE_CHARS_MAX,
  TARGET_RETRY_MS,
  TOUR_CLICK_ADVANCE_MS,
  TOUR_STEPS_MAX,
} from "../shared/config.ts";
import { field, record } from "../shared/util.ts";
import { BLUE, FIND_TARGET_FUNCTION, Z_INDEX_MAX, pairUp, quote, targetSpec } from "./page.ts";

/** One walkthrough step: the element to spotlight (or `-` for none) and what to tell the user. */
export type TourStep = { target: string; note: string };

/** A walkthrough as the page script draws it. `start` counts from 0. */
export type Tour = { id: string; title: string; steps: TourStep[]; start: number };

/** What the page reports about the walkthrough it shows. */
export type TourState = {
  id: string;
  step: number;
  status: "open" | "done" | "closed" | "replaced";
  clicked: boolean;
};

const TOUR_ID = "__browse_tour";
const SPOTLIGHT_PAD_PX = 6;
const CARD_GAP_PX = 16;
const EDGE_MARGIN_PX = 8;
const ARROW_INSET_PX = 18;
const PULSE_MS = 1400;
const NEXT_STEP = 1;
const STATUSES: readonly TourState["status"][] = ["open", "done", "closed", "replaced"];
const isStatus = (value: unknown): value is TourState["status"] =>
  STATUSES.some((status) => status === value);

/**
 * Reads `tour` step arguments: pairs of target and note, at most {@link TOUR_STEPS_MAX}.
 *
 * @throws Error when the words are not pairs or there are too many.
 */
export function tourStepsFrom(args: readonly string[]): TourStep[] {
  const pairs = pairUp(
    args,
    'tour takes TAB, then pairs of target and note: tour TAB @3 "Open the menu" text:Settings "Choose Settings"',
  );
  if (pairs.length > TOUR_STEPS_MAX) {
    throw new Error(`a walkthrough has at most ${TOUR_STEPS_MAX} steps, got ${pairs.length}`);
  }
  return pairs.map(([target, note]) => ({ target, note: note.slice(0, MARK_NOTE_CHARS_MAX) }));
}

/**
 * The page script that shows a walkthrough: the page dims except for the step's element, which
 * gets a pulsing ring, and a card beside it says what to do, with Back, Next and close. Clicking the
 * spotlighted element moves to the next step. A step whose element is not on the page yet shows
 * the card in the middle and waits for it. Escape closes the walkthrough. The page keeps its state
 * in `window.__b_tour`; a page load wipes it, and {@link stepAfterNavigation} decides where to resume.
 */
export function tourScript(tour: Tour): string {
  const steps = tour.steps.map((step) => ({ spec: targetSpec(step.target), note: step.note }));
  return `(() => {
  const ID = ${quote(TOUR_ID)};
  if (window.__b_tour_stop) window.__b_tour_stop();
  document.getElementById(ID)?.remove();
  const find = ${FIND_TARGET_FUNCTION};
  const steps = ${quote(steps)};
  const state = { id: ${quote(tour.id)}, step: ${tour.start}, status: "open", clicked: false, waiters: [] };
  const notify = () => { for (const done of state.waiters.splice(0)) done(); };
  window.__b_tour = state;
  const host = document.createElement("div");
  host.id = ID;
  host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:${Z_INDEX_MAX}";
  const root = host.attachShadow({ mode: "closed" });
  const make = (tag, css, text) => {
    const d = document.createElement(tag);
    d.style.cssText = css;
    if (text !== undefined) d.textContent = text;
    return d;
  };
  const hole = make("div", "position:absolute;border-radius:10px;box-shadow:0 0 0 100vmax rgba(15,23,42,.55);transition:all 250ms ease");
  const ring = make("div", "position:absolute;box-sizing:border-box;border:3px solid ${BLUE};border-radius:10px;transition:all 250ms ease");
  ring.animate([{ boxShadow: "0 0 0 0 rgba(26,115,232,.65)" }, { boxShadow: "0 0 0 14px rgba(26,115,232,0)" }], { duration: ${PULSE_MS}, iterations: Infinity });
  const card = make("div", "position:absolute;width:320px;box-sizing:border-box;background:#fff;color:#202124;border-radius:12px;box-shadow:0 12px 36px rgba(0,0,0,.32);padding:14px 16px;font:14px/1.45 system-ui;pointer-events:auto;transition:left 200ms ease,top 200ms ease");
  const arrow = make("div", "position:absolute;width:14px;height:14px;background:#fff;transform:rotate(45deg)");
  const titleRow = make("div", "display:flex;align-items:center;gap:8px;margin-bottom:2px");
  const heading = make("div", "flex:1;font-weight:700;color:${BLUE}", ${quote(tour.title)});
  const button = (text, css, label) => {
    const b = make("button", "all:unset;cursor:pointer;border-radius:8px;font:600 13px system-ui;" + css, text);
    b.setAttribute("aria-label", label);
    return b;
  };
  const close = button("✕", "padding:2px 6px;color:#5f6368", "Close the walkthrough");
  titleRow.append(heading, close);
  const counter = make("div", "color:#5f6368;font-size:12px;margin-bottom:8px");
  const body = make("div", "margin-bottom:10px;overflow-wrap:anywhere");
  const waiting = make("div", "display:none;color:#5f6368;font-style:italic;font-size:12px;margin-bottom:10px", "Waiting for this to appear on the page…");
  const footer = make("div", "display:flex;align-items:center;gap:8px");
  const dots = make("div", "flex:1;display:flex;gap:4px");
  const back = button("Back", "padding:6px 12px;color:#1a73e8", "Previous step");
  const next = button("Next", "padding:6px 14px;color:#fff;background:${BLUE}", "Next step");
  footer.append(dots, back, next);
  card.append(arrow, titleRow, counter, body, waiting, footer);
  root.append(hole, ring, card);

  let el = null, lookedAt = 0, scrolled = false, running = true;
  const wantsTarget = () => !!(steps[state.step].spec.css || steps[state.step].spec.text);
  const show = () => {
    const s = steps[state.step];
    counter.textContent = "Step " + (state.step + 1) + " of " + steps.length;
    body.textContent = s.note;
    back.style.visibility = state.step === 0 ? "hidden" : "visible";
    next.textContent = state.step === steps.length - 1 ? "Done" : "Next";
    dots.replaceChildren(...steps.map((_, i) => make("div", "width:6px;height:6px;border-radius:3px;background:" + (i === state.step ? "${BLUE}" : "#dadce0"))));
    el = null; lookedAt = 0; scrolled = false;
  };
  const finish = (status) => {
    state.status = status;
    running = false;
    host.remove();
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKey, true);
    window.__b_tour_stop = null;
    notify();
  };
  const go = (n) => {
    if (n >= steps.length) { finish("done"); return; }
    if (n < 0) return;
    state.step = n;
    state.clicked = false;
    show();
    notify();
  };
  const onClick = (event) => {
    const isOnTarget = state.status === "open" && el && event.composedPath().includes(el);
    if (!isOnTarget) return;
    const at = state.step;
    state.clicked = true;
    notify();
    setTimeout(() => { if (state.status === "open" && state.step === at) go(at + 1); }, ${TOUR_CLICK_ADVANCE_MS});
  };
  const onKey = (event) => { if (event.key === "Escape") finish("closed"); };
  const layout = () => {
    const needsLookup = wantsTarget() && (!el || !el.isConnected) && Date.now() - lookedAt > ${TARGET_RETRY_MS};
    if (needsLookup) {
      lookedAt = Date.now();
      el = find(steps[state.step].spec);
      if (el && !scrolled) { el.scrollIntoView({ block: "center", behavior: "smooth" }); scrolled = true; }
    }
    if (el && !el.isConnected) el = null;
    waiting.style.display = wantsTarget() && !el ? "block" : "none";
    const vw = innerWidth, vh = innerHeight, w = card.offsetWidth, h = card.offsetHeight, M = ${EDGE_MARGIN_PX};
    if (!el) {
      Object.assign(hole.style, { left: vw / 2 + "px", top: vh / 2 + "px", width: "0px", height: "0px" });
      ring.style.display = arrow.style.display = "none";
      card.style.left = (vw - w) / 2 + "px";
      card.style.top = (vh - h) / 2 + "px";
      return;
    }
    const r = el.getBoundingClientRect(), P = ${SPOTLIGHT_PAD_PX}, G = ${CARD_GAP_PX};
    const spot = { left: r.left - P, top: r.top - P, width: r.width + 2 * P, height: r.height + 2 * P };
    for (const node of [hole, ring]) Object.assign(node.style, { left: spot.left + "px", top: spot.top + "px", width: spot.width + "px", height: spot.height + "px" });
    ring.style.display = arrow.style.display = "block";
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const clampX = (x) => Math.min(Math.max(x, M), vw - w - M);
    const clampY = (y) => Math.min(Math.max(y, M), vh - h - M);
    const sides = [
      { side: "below", fits: spot.top + spot.height + G + h <= vh - M, x: clampX(cx - w / 2), y: spot.top + spot.height + G },
      { side: "above", fits: spot.top - G - h >= M, x: clampX(cx - w / 2), y: spot.top - G - h },
      { side: "right", fits: spot.left + spot.width + G + w <= vw - M, x: spot.left + spot.width + G, y: clampY(cy - h / 2) },
      { side: "left", fits: spot.left - G - w >= M, x: spot.left - G - w, y: clampY(cy - h / 2) },
    ];
    const pick = sides.find((s) => s.fits) || { ...sides[0], y: clampY(sides[0].y) };
    card.style.left = pick.x + "px";
    card.style.top = pick.y + "px";
    const A = ${ARROW_INSET_PX};
    const along = (value, size) => Math.min(Math.max(value, A), size - A) - 7 + "px";
    Object.assign(arrow.style, { left: "", top: "", right: "", bottom: "" });
    if (pick.side === "below") Object.assign(arrow.style, { top: "-7px", left: along(cx - pick.x, w) });
    if (pick.side === "above") Object.assign(arrow.style, { bottom: "-7px", left: along(cx - pick.x, w) });
    if (pick.side === "right") Object.assign(arrow.style, { left: "-7px", top: along(cy - pick.y, h) });
    if (pick.side === "left") Object.assign(arrow.style, { right: "-7px", top: along(cy - pick.y, h) });
  };
  const tick = () => {
    if (!running) return;
    if (!host.isConnected) document.documentElement.appendChild(host);
    layout();
    requestAnimationFrame(tick);
  };
  close.addEventListener("click", () => finish("closed"));
  back.addEventListener("click", () => go(state.step - 1));
  next.addEventListener("click", () => go(state.step + 1));
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKey, true);
  window.__b_tour_stop = () => finish("replaced");
  show();
  document.documentElement.appendChild(host);
  layout();
  requestAnimationFrame(tick);
  return { step: state.step, found: !!el };
})()`;
}

/** The page script that reads the walkthrough's state, or null when the page shows none. */
export const TOUR_STATE = `(() => {
  const t = window.__b_tour;
  return t ? { id: String(t.id), step: Number(t.step), status: String(t.status), clicked: t.clicked === true } : null;
})()`;

/**
 * The page script that waits up to `ms` for the walkthrough to change (a step, a click on the
 * spotlighted element, or its end) and then returns its state like {@link TOUR_STATE}. Waiting for
 * the change rather than polling means a click that loads another page is still reported, because
 * the answer leaves before the old page goes.
 */
export const tourWaitScript = (ms: number): string => `(() => {
  const t = window.__b_tour;
  if (!t) return null;
  const read = () => ({ id: String(t.id), step: Number(t.step), status: String(t.status), clicked: t.clicked === true });
  if (t.status !== "open" || !Array.isArray(t.waiters)) return read();
  return new Promise((resolve) => {
    const done = () => resolve(read());
    t.waiters.push(done);
    setTimeout(() => {
      const at = t.waiters.indexOf(done);
      if (at >= 0) t.waiters.splice(at, 1);
      done();
    }, ${ms});
  });
})()`;

/** The page script that removes a walkthrough the page still shows. */
export const END_TOUR = `(() => { if (window.__b_tour_stop) window.__b_tour_stop(); return 1; })()`;

/**
 * The page script that tells whether each target is on the page now. A `-` target always counts
 * as present, since its step needs no element.
 */
export const presenceScript = (targets: readonly string[]): string => `(() => {
  const find = ${FIND_TARGET_FUNCTION};
  return ${quote(targets.map((target) => targetSpec(target)))}.map((spec) => !(spec.css || spec.text) || !!find(spec));
})()`;

/**
 * Reads what {@link TOUR_STATE} returned. Anything else, including null, reads as no walkthrough.
 */
export function tourStateFrom(value: unknown): TourState | null {
  const state = record(value);
  const [id, step, status, clicked] = ["id", "step", "status", "clicked"].map((key) =>
    field(state, key),
  );
  const isWellFormed = typeof id === "string" && typeof step === "number" && isStatus(status);
  if (!isWellFormed) {
    return null;
  }
  return { id, step, status, clicked: clicked === true };
}

/**
 * Where a walkthrough resumes after a page load wiped it. The step whose element the user clicked
 * is done, so the next one shows. Otherwise, when the current step's element is gone and the next
 * step's is here, the click that loaded the page most likely was that step, so the next one shows.
 * Otherwise the same step shows again. A result equal to the step count means the walkthrough is done.
 */
export function stepAfterNavigation(
  last: { step: number; clicked: boolean },
  present: { current: boolean; next: boolean },
): number {
  const movedOn = last.clicked || (!present.current && present.next);
  return movedOn ? last.step + NEXT_STEP : last.step;
}
