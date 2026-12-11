import { AUDIT_KEY } from "./audit.js";
import { normalizeCode } from "./pairing.js";
import {
  CODE_EXECUTION_SITES,
  DEFAULT_SETTINGS,
  MAXIMUM_SECURITY,
  lockedKeys,
  resolveSettings,
} from "./policy.js";

const one = (selector) => document.querySelector(selector);
const controls = [...document.querySelectorAll("[data-setting]")];
const isList = (key) => Array.isArray(DEFAULT_SETTINGS[key]);
const linesOf = (text) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const PILL_STATES = { connected: "connected", "pairing…": "pending" };

async function renderStatus() {
  const { pairKey, pairCode, pairStatus } = await chrome.storage.local.get([
    "pairKey",
    "pairCode",
    "pairStatus",
  ]);
  const text = pairCode ? "pairing…" : (pairStatus ?? (pairKey ? "paired" : "not paired"));
  const pill = one("#status");
  pill.textContent = text;
  pill.dataset.state = PILL_STATES[text] ?? (pairKey ? "pending" : "off");
}

one("#pair").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = one("#code");
  const code = normalizeCode(input.value);
  const error = one("#pair-error");
  error.hidden = Boolean(code);
  if (!code) {
    error.textContent = "That is not a pairing code: 12 letters and digits, like XXXX-XXXX-XXXX.";
    return;
  }
  input.value = "";
  void chrome.storage.local.set({ pairCode: code, pairStatus: "pairing…" });
});

one("#forget").addEventListener("click", () => {
  void chrome.storage.local
    .remove(["pairKey", "pairCode"])
    .then(() => chrome.storage.local.set({ pairStatus: "not paired" }));
});

function saveRules(overrides = {}) {
  const settings = Object.fromEntries(
    controls.map((element) => {
      const key = element.dataset.setting;
      return [key, isList(key) ? linesOf(element.value) : element.checked];
    }),
  );
  void chrome.storage.local.set({ settings: { ...settings, ...overrides } });
}

// Settings live in chrome.storage.local, which survives closing windows and restarting Chrome.
// The focused control is skipped: refilling it would move the caret while the user types.
async function fillRules() {
  const [{ settings }, managed] = await Promise.all([
    chrome.storage.local.get("settings"),
    chrome.storage.managed.get().catch(() => ({})),
  ]);
  const resolved = resolveSettings(settings, managed);
  const locked = lockedKeys(managed);
  for (const element of controls) {
    const key = element.dataset.setting;
    element.disabled = locked.includes(key);
    const label = document.querySelector(`label[for="${key}"] strong`);
    label.querySelector(".managed")?.remove();
    if (element.disabled) {
      const tag = document.createElement("span");
      tag.className = "managed";
      tag.textContent = "Managed";
      label.append(tag);
    }
    if (element === document.activeElement) {
      continue;
    }
    if (isList(key)) {
      element.value = resolved[key].join("\n");
    } else {
      element.checked = resolved[key];
    }
  }
  one("#locked").hidden = locked.length === 0;
  one("#paused-banner").hidden = !resolved.paused;
}

const AUDIT_SHOWN = 200;

function auditRow({ at, action, site, outcome, count, detail }) {
  const row = document.createElement("li");
  const time = document.createElement("time");
  time.dateTime = new Date(at).toISOString();
  time.textContent = new Date(at).toLocaleTimeString();
  const tag = document.createElement("span");
  tag.className = `tag ${outcome}`;
  tag.textContent = outcome;
  const what = document.createElement("span");
  what.className = "what";
  what.textContent = [action, site, count > 1 ? `×${count}` : ""].filter(Boolean).join("  ");
  what.title = what.textContent;
  row.append(time, tag, what);
  if (detail) {
    const note = document.createElement("span");
    note.className = "detail";
    note.textContent = detail;
    row.append(note);
  }
  return row;
}

async function renderAudit() {
  const { [AUDIT_KEY]: entries = [] } = await chrome.storage.local.get(AUDIT_KEY);
  one("#audit").replaceChildren(...entries.slice(-AUDIT_SHOWN).toReversed().map(auditRow));
  one("#audit-empty").hidden = entries.length > 0;
}

one("#clear-audit").addEventListener("click", () => void chrome.storage.local.remove(AUDIT_KEY));
one("#rules").addEventListener("input", () => saveRules());
one("#rules").addEventListener("submit", (event) => event.preventDefault());
one("#maximum").addEventListener("click", () => saveRules(MAXIMUM_SECURITY));

// Another window's panel, the agent or an administrator's policy can change these while the panel is open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "managed" || changes.settings) {
    void fillRules();
  }
  if (changes[AUDIT_KEY]) {
    void renderAudit();
  }
  if (changes.pairKey || changes.pairCode || changes.pairStatus) {
    void renderStatus();
  }
});

one("#code-sites").textContent = CODE_EXECUTION_SITES.join(", ");
void renderStatus();
void fillRules();
void renderAudit();
