import { MARK_NOTE_CHARS_MAX, MARKS_MAX, TARGET_RETRY_MS } from "../shared/config.ts";
import { FIND_TARGET_FUNCTION, Z_INDEX_MAX, pairUp, quote, targetSpec } from "./page.ts";

/** How a marked element differs: drawn orange, green or red, and named in its callout. */
export type MarkKind = "changed" | "added" | "removed";

/**
 * One annotation: what to outline, the callout text, and its kind. Target `-` lists it without an
 * outline. `subject` names the element in the corner list only, so the callout stays short.
 */
export type Mark = { target: string; note: string; kind: MarkKind; subject?: string };

const MARKS_ID = "__browse_marks";
const KIND_COLORS: Record<MarkKind, string> = {
  changed: "#e8590c",
  added: "#2f9e44",
  removed: "#c92a2a",
};
const FILL_ALPHA_HEX = "18";
const CALLOUT_GAP_PX = 34;
const EDGE_MARGIN_PX = 8;
const BOX_PAD_PX = 4;
const ARROW_HEAD_PX = 10;
const ARROW_MIN_PX = 6;
const TEXT_OVERLAP_WEIGHT = 4;
const OWN_OVERLAP_WEIGHT = 2;
const DISTANCE_WEIGHT = 0.5;
const RELAYOUT_EVERY_FRAMES = 30;
const FLASH_MS = 500;
const DEFAULT_TITLE = "What changed";
const KIND_PREFIX = /^(added|removed|changed):\s*(.*)$/is;

/**
 * Reads `mark` arguments: pairs of target and note, at most {@link MARKS_MAX}. A note that starts
 * with `added:` or `removed:` gets that kind; any other note is a change.
 *
 * @throws Error when the words are not pairs or there are too many.
 */
export function marksFrom(args: readonly string[]): Mark[] {
  const pairs = pairUp(
    args,
    'mark takes TAB, then pairs of target and note: mark TAB @3 "Button is now blue" text:Pricing "Moved to the top"',
  );
  if (pairs.length > MARKS_MAX) {
    throw new Error(`mark draws at most ${MARKS_MAX} notes at a time, got ${pairs.length}`);
  }
  return pairs.map(([target, note]) => {
    const [, prefix, rest] = KIND_PREFIX.exec(note) ?? [];
    const named = prefix?.toLowerCase();
    const kind = named === "added" || named === "removed" ? named : "changed";
    return { target, note: rest ?? note, kind };
  });
}

/**
 * The page script that draws marks: an outline with a number on each target, a callout with an
 * arrow pointing at it, and a list in the corner that scrolls to a mark when clicked. It replaces
 * any marks already drawn, follows scrolling and layout changes, and stays until `CLEAR_MARKS`
 * runs, the user clicks its close button, or the page loads again. It returns the indexes of
 * marks whose target is not on the page.
 */
export function marksScript(marks: readonly Mark[], title = DEFAULT_TITLE): string {
  const shown = marks.map((mark) => ({
    spec: targetSpec(mark.target),
    note: mark.note.slice(0, MARK_NOTE_CHARS_MAX),
    subject: (mark.subject ?? "").slice(0, MARK_NOTE_CHARS_MAX),
    kind: mark.kind,
    color: KIND_COLORS[mark.kind],
  }));
  return `(() => {
  const ID = ${quote(MARKS_ID)};
  if (window.__b_marks_stop) window.__b_marks_stop();
  document.getElementById(ID)?.remove();
  const find = ${FIND_TARGET_FUNCTION};
  const marks = ${quote(shown)};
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
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible";
  root.append(svg);
  const hasTarget = (m) => !!(m.spec.css || m.spec.text);
  const items = marks.map((m, i) => {
    const n = String(i + 1);
    const box = make("div", "position:absolute;display:none;box-sizing:border-box;border:2px solid " + m.color + ";background:" + m.color + "${FILL_ALPHA_HEX};border-radius:6px");
    box.append(make("div", "position:absolute;left:-12px;top:-12px;width:22px;height:22px;border-radius:11px;background:" + m.color + ";color:#fff;font:700 12px/22px system-ui;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.3)", n));
    const note = make("div", "position:absolute;display:none;max-width:240px;background:#fff;color:#1f2328;border:2px solid " + m.color + ";border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.2);padding:7px 10px;font:13px/1.35 system-ui");
    note.append(make("div", "font:700 11px system-ui;letter-spacing:.04em;text-transform:uppercase;color:" + m.color + ";margin-bottom:2px", n + " · " + m.kind), make("div", "", m.note));
    const line = document.createElementNS(NS, "path");
    line.setAttribute("stroke", m.color);
    line.setAttribute("stroke-width", "2");
    line.setAttribute("fill", "none");
    const head = document.createElementNS(NS, "path");
    head.setAttribute("fill", m.color);
    svg.append(line, head);
    root.append(box, note);
    return { m, box, note, line, head, el: null };
  });

  let notesShown = true;
  const legend = make("div", "position:absolute;right:16px;bottom:16px;width:310px;max-height:45vh;overflow:auto;background:#fff;color:#1f2328;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.28);font:13px/1.4 system-ui;pointer-events:auto");
  const header = make("div", "position:sticky;top:0;background:#fff;display:flex;align-items:center;gap:6px;padding:10px 12px;border-bottom:1px solid #eaecef");
  const button = (text, label) => {
    const b = make("button", "all:unset;cursor:pointer;padding:3px 8px;border-radius:6px;font:600 12px system-ui;color:#57606a;background:#f3f4f6", text);
    b.setAttribute("aria-label", label);
    return b;
  };
  const toggle = button("Hide notes", "Hide or show the callouts");
  const close = button("✕", "Remove these marks");
  header.append(make("div", "flex:1;min-width:0;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis", ${quote(title)}), make("div", "flex:none;padding:1px 7px;border-radius:9px;background:#eaecef;font:700 11px/16px system-ui", String(marks.length)), toggle, close);
  legend.append(header);
  for (const it of items) {
    const row = make("div", "display:flex;gap:8px;padding:8px 12px;border-bottom:1px solid #f3f4f6;cursor:" + (hasTarget(it.m) ? "pointer" : "default"));
    row.append(make("div", "flex:none;width:20px;height:20px;border-radius:10px;background:" + it.m.color + ";color:#fff;font:700 11px/20px system-ui;text-align:center", String(items.indexOf(it) + 1)));
    const body = make("div", "flex:1;min-width:0");
    body.append(make("div", "font:700 11px system-ui;text-transform:uppercase;letter-spacing:.04em;color:" + it.m.color, it.m.kind));
    if (it.m.subject) body.append(make("div", "font-weight:600;overflow-wrap:anywhere", it.m.subject));
    body.append(make("div", "overflow-wrap:anywhere;color:#424a53", it.m.note));
    it.missing = make("div", "display:none;color:#8c959f;font-size:12px", "Not on this page");
    body.append(it.missing);
    row.append(body);
    row.addEventListener("click", () => {
      if (!it.el) return;
      it.el.scrollIntoView({ block: "center", behavior: "smooth" });
      it.box.animate([{ transform: "scale(1)" }, { transform: "scale(1.08)" }, { transform: "scale(1)" }], { duration: ${FLASH_MS}, iterations: 2 });
    });
    legend.append(row);
  }
  root.append(legend);

  const hide = (...nodes) => { for (const node of nodes) node.style.display = "none"; };
  const closest = (x, y, r) => [Math.min(Math.max(x, r.left), r.right), Math.min(Math.max(y, r.top), r.bottom)];
  const resolve = () => {
    for (const it of items) {
      const isUsable = it.el && it.el.isConnected;
      if (!isUsable) it.el = hasTarget(it.m) ? find(it.m.spec) : null;
      it.missing.style.display = hasTarget(it.m) && !it.el ? "block" : "none";
    }
  };
  const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const place = () => {
    const vw = innerWidth, vh = innerHeight, M = ${EDGE_MARGIN_PX}, P = ${BOX_PAD_PX}, G = ${CALLOUT_GAP_PX};
    const shown = [];
    for (const it of items) {
      const r = it.el ? it.el.getBoundingClientRect() : null;
      const onScreen = r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
      if (!onScreen) { hide(it.box, it.note, it.line, it.head); continue; }
      it.outline = { left: r.left - P, top: r.top - P, right: r.right + P, bottom: r.bottom + P };
      Object.assign(it.box.style, { display: "block", left: it.outline.left + "px", top: it.outline.top + "px", width: it.outline.right - it.outline.left + "px", height: it.outline.bottom - it.outline.top + "px" });
      shown.push(it);
    }
    const texts = [legend.getBoundingClientRect()];
    for (const it of shown) {
      if (!notesShown) { hide(it.note, it.line, it.head); continue; }
      it.note.style.display = "block";
      const o = it.outline, w = it.note.offsetWidth, h = it.note.offsetHeight;
      const cx = (o.left + o.right) / 2, cy = (o.top + o.bottom) / 2;
      const across = [cx - w / 2, o.left, o.right - w], down = [cy - h / 2, o.top, o.bottom - h];
      const spots = [
        ...down.map((y) => [o.right + G, y]),
        ...down.map((y) => [o.left - G - w, y]),
        ...across.map((x) => [x, o.bottom + G]),
        ...across.map((x) => [x, o.top - G - h]),
      ].map(([x, y]) => {
        const left = Math.min(Math.max(x, M), vw - w - M), top = Math.min(Math.max(y, M), vh - h - M);
        return { left, top, right: left + w, bottom: top + h };
      });
      const cost = (s) =>
        ${TEXT_OVERLAP_WEIGHT} * texts.reduce((sum, t) => sum + area(s, t), 0) +
        ${OWN_OVERLAP_WEIGHT} * area(s, o) +
        shown.reduce((sum, other) => sum + (other === it ? 0 : area(s, other.outline)), 0) +
        ${DISTANCE_WEIGHT} * Math.hypot((s.left + s.right) / 2 - cx, (s.top + s.bottom) / 2 - cy);
      const spot = spots.reduce((best, s) => (cost(s) < cost(best) ? s : best));
      texts.push(spot);
      it.note.style.left = spot.left + "px";
      it.note.style.top = spot.top + "px";
      const [sx, sy] = closest(cx, cy, spot);
      const [ex, ey] = closest(sx, sy, o);
      const length = Math.hypot(ex - sx, ey - sy);
      if (length < ${ARROW_MIN_PX}) { hide(it.line, it.head); continue; }
      const ux = (ex - sx) / length, uy = (ey - sy) / length, A = ${ARROW_HEAD_PX};
      const bx = ex - ux * A, by = ey - uy * A;
      it.line.style.display = it.head.style.display = "";
      it.line.setAttribute("d", "M" + sx + " " + sy + "L" + bx + " " + by);
      it.head.setAttribute("d", "M" + ex + " " + ey + "L" + (bx - uy * A / 2) + " " + (by + ux * A / 2) + "L" + (bx + uy * A / 2) + " " + (by - ux * A / 2) + "Z");
    }
  };
  let running = true, frames = 0, last = "";
  const tick = () => {
    if (!running) return;
    if (!host.isConnected) document.documentElement.appendChild(host);
    if (++frames % ${RELAYOUT_EVERY_FRAMES} === 0) resolve();
    const signature = items.map((it) => {
      if (!it.el) return "-";
      const r = it.el.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height].map(Math.round).join(",");
    }).join(";") + innerWidth + "x" + innerHeight + notesShown;
    if (signature !== last) { last = signature; place(); }
    requestAnimationFrame(tick);
  };
  const stop = () => {
    running = false;
    host.remove();
    window.__b_marks_stop = null;
  };
  window.__b_marks_stop = stop;
  toggle.addEventListener("click", () => {
    notesShown = !notesShown;
    toggle.textContent = notesShown ? "Hide notes" : "Show notes";
  });
  close.addEventListener("click", stop);
  document.documentElement.appendChild(host);
  resolve();
  place();
  requestAnimationFrame(tick);
  setTimeout(() => { resolve(); place(); }, ${TARGET_RETRY_MS});
  return items.flatMap((it, i) => (hasTarget(it.m) && !it.el ? [i] : []));
})()`;
}

/** The page script that removes drawn marks. It returns true when there were marks to remove. */
export const CLEAR_MARKS = `(() => {
  if (window.__b_marks_stop) { window.__b_marks_stop(); return true; }
  const old = document.getElementById(${quote(MARKS_ID)});
  if (old) old.remove();
  return !!old;
})()`;
