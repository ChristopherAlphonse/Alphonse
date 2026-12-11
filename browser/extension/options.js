import { normalizeCode } from "./pairing.js";
import { lockedKeys, resolveSettings } from "./policy.js";

const status = document.querySelector("#status");
const input = document.querySelector("#code");

async function render() {
  const { pairKey, pairCode, pairStatus } = await chrome.storage.local.get([
    "pairKey",
    "pairCode",
    "pairStatus",
  ]);
  if (pairCode) {
    status.textContent = "pairing…";
  } else {
    status.textContent = pairStatus ?? (pairKey ? "paired" : "not paired");
  }
}

document.querySelector("#pair").addEventListener("submit", (event) => {
  event.preventDefault();
  const code = normalizeCode(input.value);
  if (!code) {
    status.textContent = "that is not a pairing code: 12 letters and digits, like XXXX-XXXX-XXXX";
    return;
  }
  input.value = "";
  void chrome.storage.local.set({ pairCode: code, pairStatus: "pairing…" });
});

document.querySelector("#forget").addEventListener("click", () => {
  void chrome.storage.local
    .remove(["pairKey", "pairCode"])
    .then(() => chrome.storage.local.set({ pairStatus: "not paired" }));
});

chrome.storage.onChanged.addListener(() => void render());
void render();

const LIST_KEYS = ["allowedSites", "blockedSites"];
const FLAG_KEYS = ["guardScripts", "blockDownloads"];
const control = (key) => document.querySelector(`#${key}`);
const linesOf = (text) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

function saveRules() {
  const settings = Object.fromEntries([
    ...LIST_KEYS.map((key) => [key, linesOf(control(key).value)]),
    ...FLAG_KEYS.map((key) => [key, control(key).checked]),
  ]);
  void chrome.storage.local.set({ settings });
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
  for (const key of [...LIST_KEYS, ...FLAG_KEYS]) {
    const element = control(key);
    element.disabled = locked.includes(key);
    if (element === document.activeElement) {
      continue;
    }
    if (LIST_KEYS.includes(key)) {
      element.value = resolved[key].join("\n");
    } else {
      element.checked = resolved[key];
    }
  }
  document.querySelector("#locked").hidden = locked.length === 0;
}

document.querySelector("#rules").addEventListener("input", saveRules);
// Another window's panel or an administrator's policy can change the rules while this one is open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "managed" || changes.settings) {
    void fillRules();
  }
});
void fillRules();
