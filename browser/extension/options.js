import { normalizeCode } from "./pairing.js";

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

document.querySelector("#pair").addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = normalizeCode(input.value);
  if (!code) {
    status.textContent = "that is not a pairing code: 12 letters and digits, like XXXX-XXXX-XXXX";
    return;
  }
  input.value = "";
  await chrome.storage.local.set({ pairCode: code, pairStatus: "pairing…" });
});

document.querySelector("#forget").addEventListener("click", async () => {
  await chrome.storage.local.remove(["pairKey", "pairCode"]);
  await chrome.storage.local.set({ pairStatus: "not paired" });
});

chrome.storage.onChanged.addListener(() => void render());
void render();
