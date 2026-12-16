import { AUDIT_KEY } from "./audit.js";
import { normalizeCode } from "./pairing.js";
import { CODE_EXECUTION_SITES, MAXIMUM_SECURITY, lockedKeys, resolveSettings } from "./policy.js";
import { folderEntry, hostEntry } from "./sites.js";

const one = (selector) => document.querySelector(selector);
const switches = [...document.querySelectorAll("input[data-setting]")];
const listFields = [...document.querySelectorAll("[data-list]")];
const SAVED_SHOWN_MS = 2000;

const lists = { allowedSites: [], blockedSites: [], uploadFolders: [] };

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

let savedTimer;
function announce(text) {
  const saved = one("#saved");
  saved.textContent = text;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => {
    saved.textContent = "";
  }, SAVED_SHOWN_MS);
}

async function saveRules(overrides = {}) {
  const settings = {
    ...Object.fromEntries(switches.map((element) => [element.dataset.setting, element.checked])),
    ...lists,
    ...overrides,
  };
  try {
    await chrome.storage.local.set({ settings });
    announce("Saved");
  } catch (error) {
    announce(`Not saved: ${error?.message ?? error}`);
  }
}

function markManaged(key, managed) {
  const title = one(`[data-title="${key}"]`);
  title.querySelector(".managed")?.remove();
  if (managed) {
    const tag = document.createElement("span");
    tag.className = "managed";
    tag.textContent = "Managed";
    title.append(tag);
  }
}

function siteRow(key, site, managed) {
  const row = document.createElement("li");
  const name = document.createElement("span");
  name.textContent = site;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove";
  remove.disabled = managed;
  remove.setAttribute("aria-label", `Remove ${site}`);
  remove.addEventListener("click", () => {
    lists[key] = lists[key].filter((entry) => entry !== site);
    void saveRules();
  });
  row.append(name, remove);
  return row;
}

function renderList(field, managed) {
  const key = field.dataset.list;
  const rows = lists[key].map((site) => siteRow(key, site, managed));
  if (rows.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = key === "allowedSites" ? "No list: every site is allowed" : "None";
    rows.push(empty);
  }
  field.querySelector(".sites").replaceChildren(...rows);
  for (const control of field.querySelectorAll(".site-add input, .site-add button")) {
    control.disabled = managed;
  }
}

async function fillRules() {
  const [{ settings }, managed] = await Promise.all([
    chrome.storage.local.get("settings"),
    chrome.storage.managed.get().catch(() => ({})),
  ]);
  const resolved = resolveSettings(settings, managed);
  const locked = lockedKeys(managed);
  for (const element of switches) {
    const key = element.dataset.setting;
    element.disabled = locked.includes(key);
    element.checked = resolved[key];
    markManaged(key, element.disabled);
  }
  for (const field of listFields) {
    const key = field.dataset.list;
    lists[key] = resolved[key];
    markManaged(key, locked.includes(key));
    renderList(field, locked.includes(key));
  }
  one("#locked").hidden = locked.length === 0;
  one("#paused-banner").hidden = !resolved.paused;
}

for (const field of listFields) {
  const key = field.dataset.list;
  const input = field.querySelector(".site-add input");
  const error = field.querySelector(".site-error");
  field.querySelector(".site-add").addEventListener("submit", (event) => {
    event.preventDefault();
    const isFolder = key === "uploadFolders";
    const typed = input.value.trim();
    const hostOrBlank = /\s/.test(typed) ? "" : hostEntry(typed);
    const site = isFolder ? folderEntry(typed) : hostOrBlank;
    error.hidden = Boolean(site);
    if (!site) {
      error.textContent = isFolder
        ? "Enter one absolute folder, like /Users/you/Desktop/uploads."
        : "Enter one site, like example.com or example.com/app.";
      return;
    }
    input.value = "";
    if (!lists[key].includes(site)) {
      lists[key] = [...lists[key], site];
    }
    void saveRules();
  });
}

const AUDIT_SHOWN = 200;
const SINGLE_OCCURRENCE = 1;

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
  what.textContent = [action, site, count > SINGLE_OCCURRENCE ? `×${count}` : ""]
    .filter(Boolean)
    .join("  ");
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
for (const element of switches) {
  element.addEventListener("change", () => void saveRules());
}
one("#maximum").addEventListener("click", () => void saveRules(MAXIMUM_SECURITY));

chrome.storage.onChanged.addListener((changes, area) => {
  const settingsChanged = area === "managed" || changes.settings;
  if (settingsChanged) {
    void fillRules();
  }
  if (changes[AUDIT_KEY]) {
    void renderAudit();
  }
  const pairingChanged = changes.pairKey || changes.pairCode || changes.pairStatus;
  if (pairingChanged) {
    void renderStatus();
  }
});

one("#code-sites").textContent = CODE_EXECUTION_SITES.join(", ");
void renderStatus();
void fillRules();
void renderAudit();
