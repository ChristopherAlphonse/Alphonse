// Generated from ask/compact.ts by scripts/build-dashboard.ts. Do not edit.
import { requireElement } from "/static/lib/dom.js";
import { isRecord } from "/static/store/payloads.js";
import { API, askState, ELEMENT, requireDependencies } from "/static/ask/state.js";
export function showCompact() {
  const button = requireElement(ELEMENT.compact);
  const { autoCompact, compactAt, contextPct } = askState;
  button.textContent = autoCompact ? `Auto-compact on, ${compactAt}%` : "Auto-compact off";
  button.setAttribute("aria-checked", String(autoCompact));
  button.title = autoCompact ? `On for the whole board: the ask bar and every stage run compact past ${compactAt}% of the context window.` : "Off: Alphonse sets no compaction. Each CLI keeps its own defaults.";
  requireElement(ELEMENT.contextPct).textContent = contextPct === null ? "" : `${contextPct}% full`;
}
function applyCompact(payload) {
  if (isRecord(payload)) {
    const { auto_compact: on, compact_at: at } = payload;
    if (typeof on === "boolean") {
      askState.autoCompact = on;
    }
    if (typeof at === "number") {
      askState.compactAt = at;
    }
  }
  showCompact();
}
async function loadCompact() {
  try {
    const response = await requireDependencies().request(API.compact);
    if (response.ok) {
      applyCompact(await response.json());
    }
  } catch {}
}
async function toggleCompact() {
  try {
    const response = await requireDependencies().request(API.compact, {
      method: "POST",
      body: JSON.stringify({ on: !askState.autoCompact })
    });
    if (response.ok) {
      applyCompact(await response.json());
    }
  } catch {}
}
export function wireCompact() {
  requireElement(ELEMENT.compact).onclick = toggleCompact;
  showCompact();
  loadCompact();
}
