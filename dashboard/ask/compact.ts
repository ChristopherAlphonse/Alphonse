import { requireElement } from "/static/lib/dom.js";
import { isRecord } from "/static/store/payloads.js";
import { API, askState, ELEMENT, requireDependencies } from "/static/ask/state.js";

export function showCompact(): void {
  const button = requireElement(ELEMENT.compact);
  const { autoCompact, compactAt, contextPct } = askState;
  button.textContent = autoCompact ? `Auto-compact on, ${compactAt}%` : "Auto-compact off";
  button.setAttribute("aria-checked", String(autoCompact));
  button.title = autoCompact
    ? `On for the whole board: the ask bar and every stage run compact past ${compactAt}% of the context window.`
    : "Off: Alphonse sets no compaction. Each CLI keeps its own defaults.";
  requireElement(ELEMENT.contextPct).textContent = contextPct === null ? "" : `${contextPct}% full`;
}

function applyCompact(payload: unknown): void {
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

async function loadCompact(): Promise<void> {
  try {
    const response = await requireDependencies().request(API.compact);
    if (response.ok) {
      applyCompact(await response.json());
    }
  } catch {
    // the button keeps its default until the server answers
  }
}

async function toggleCompact(): Promise<void> {
  try {
    const response = await requireDependencies().request(API.compact, {
      method: "POST",
      body: JSON.stringify({ on: !askState.autoCompact }),
    });
    if (response.ok) {
      applyCompact(await response.json());
    }
  } catch {
    // offline: the button keeps showing the saved value
  }
}

export function wireCompact(): void {
  requireElement(ELEMENT.compact).onclick = toggleCompact;
  showCompact();
  void loadCompact();
}
