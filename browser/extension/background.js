import {
  BADGE_TEXT,
  HANDOFF_KEY,
  checkAgentTurn,
  clickAction,
  endHandoff,
  handoffStatus,
  startHandoff,
  tabClosed,
} from "./handoff.js";
import { AUDIT_KEY, appendAudit, hostOf } from "./audit.js";
import { ExtensionHandshake } from "./pairing.js";
import { checkOp, guard, resolveSettings } from "./policy.js";
import { parseCommand } from "./schema.js";

const ACTION_LENGTH_MAX = 80;
// The CLI side of this number is BRIDGE_PORT in scripts/config.ts. Change both together.
const BRIDGE_PORT = 9223;
const GROUP_TITLE = "Agent";
const GROUP_COLOR = "blue";
const DEBUGGER_PROTOCOL = "1.3";
// Domains whose events feed `console` and `network`. Enabled once per attach: enabling blocks while a JS dialog is open.
const EVENT_DOMAINS = ["Runtime", "Network", "Log", "Page"];
const RECONNECT_CHECK_MS = 2000;
const KEEPALIVE_MS = 20_000;
const WAKE_ALARM = "wake";
const WAKE_ALARM_PERIOD_MINUTES = 0.5;
// Downloads carry no tab id, so one that starts this soon after an agent action is treated as the agent's.
const DOWNLOAD_BLOCK_WINDOW_MS = 8000;
const NO_GROUP = -1;

const attached = new Set();
let socket = null;
// Trust belongs to one socket, so a late message on a replaced socket is never obeyed.
let trustedSocket = null;
let connecting = false;
let lastAction = { at: 0, tab: "" };
// Kept for debugger events, which are too frequent to read storage for. Null until first read, which forwards nothing.
let knownSettings = null;

const logFailure = (what) => (error) => {
  console.log(`${what}: ${error?.message ?? error}`);
  return null;
};

const send = (message) => {
  if (socket && socket === trustedSocket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
};

// The pairing state the options page writes: `pairCode` while pairing, then `pairKey`, and `pairStatus` for the page to show.
const pairingState = () => chrome.storage.local.get(["pairKey", "pairCode"]);
const setStatus = (pairStatus) => chrome.storage.local.set({ pairStatus });

// Read on every command, so a change in the options page or in Chrome policy applies to the next one.
async function currentSettings() {
  const [{ settings }, managed] = await Promise.all([
    chrome.storage.local.get("settings"),
    chrome.storage.managed.get().catch(logFailure("managed policy")),
  ]);
  knownSettings = resolveSettings(settings, managed ?? {});
  return knownSettings;
}

let auditWrites = Promise.resolve();
// Writes run one after another, so two quick actions cannot overwrite each other's line.
function audit(entry) {
  auditWrites = auditWrites
    .then(async () => {
      const { [AUDIT_KEY]: entries } = await chrome.storage.local.get(AUDIT_KEY);
      return chrome.storage.local.set({ [AUDIT_KEY]: appendAudit(entries, entry) });
    })
    .catch(logFailure("audit"));
}

async function onHandshake(ws, handshake, message) {
  const step = await handshake.onMessage(message);
  if (step.send) {
    ws.send(JSON.stringify(step.send));
  }
  if (step.fail) {
    await setStatus(step.fail);
    if (handshake.code) {
      await chrome.storage.local.remove("pairCode");
    }
    ws.close();
    return;
  }
  if (step.trusted) {
    if (step.newKey) {
      await chrome.storage.local.set({ pairKey: step.newKey });
      await chrome.storage.local.remove("pairCode");
    }
    trustedSocket = ws;
    await setStatus("connected");
  }
}

const bridgeReachable = () =>
  fetch(`${"http:"}//127.0.0.1:${BRIDGE_PORT}/ping`, { mode: "no-cors" }).then(
    () => true,
    () => false,
  );

// The log keeps the action and site only: never page text, typed text or script source.
async function answer(message) {
  const entry = {
    at: Date.now(),
    action: String(message?.method ?? message?.op).slice(0, ACTION_LENGTH_MAX),
    site: "",
    outcome: "allowed",
  };
  try {
    send({ id: message.id, result: await handle(parseCommand(message), entry) });
  } catch (error) {
    const text = String(error?.message ?? error);
    entry.outcome = /^(blocked|refused):/.test(text) ? "blocked" : "failed";
    if (entry.outcome === "blocked") {
      entry.detail = text;
    }
    send({ id: message.id, error: text });
  }
  audit(entry);
}

async function connect() {
  if (connecting || (socket && socket.readyState <= WebSocket.OPEN)) {
    return;
  }
  connecting = true;
  try {
    const { pairKey, pairCode } = await pairingState();
    // Probe first: a refused WebSocket is logged as an error on the extensions page, a refused fetch is not.
    if ((pairKey || pairCode) && (await bridgeReachable())) {
      const ws = new WebSocket(`${"ws:"}//127.0.0.1:${BRIDGE_PORT}/ext`);
      const handshake = new ExtensionHandshake({ key: pairKey, code: pairCode });
      // Messages run one at a time, so a command never overtakes the handshake that trusts the socket.
      let queue = Promise.resolve();
      ws.onmessage = (event) => {
        queue = queue
          .then(() => {
            const message = JSON.parse(event.data);
            return ws === trustedSocket ? answer(message) : onHandshake(ws, handshake, message);
          })
          .catch(logFailure("bridge message"));
      };
      ws.onclose = () => {
        if (socket === ws) {
          socket = null;
        }
        if (trustedSocket === ws) {
          trustedSocket = null;
        }
      };
      socket = ws;
    }
  } finally {
    connecting = false;
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "managed" || changes.settings) {
    void currentSettings();
  }
  const forgotten = changes.pairKey && !changes.pairKey.newValue;
  if (changes.pairCode?.newValue || forgotten) {
    socket?.close();
    void connect();
  }
});

// These timers run as long as Chrome keeps this worker alive. The alarm wakes it again after Chrome stops it for being idle.
void connect();
void currentSettings();
setInterval(connect, RECONNECT_CHECK_MS);
setInterval(() => send({ ping: 1 }), KEEPALIVE_MS);
chrome.alarms.create(WAKE_ALARM, { periodInMinutes: WAKE_ALARM_PERIOD_MINUTES });
chrome.alarms.onAlarm.addListener(connect);

/** The tab when it is in the Agent group, else null. */
async function grantedTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const inGroup =
      tab.groupId !== NO_GROUP && (await chrome.tabGroups.get(tab.groupId)).title === GROUP_TITLE;
    return inGroup ? tab : null;
  } catch (error) {
    console.log(`tab ${tabId} is not granted: ${error?.message ?? error}`);
    return null;
  }
}

async function grant(tab) {
  const [group] = await chrome.tabGroups.query({ title: GROUP_TITLE, windowId: tab.windowId });
  const groupId = await chrome.tabs.group(
    group
      ? { tabIds: tab.id, groupId: group.id }
      : { tabIds: tab.id, createProperties: { windowId: tab.windowId } },
  );
  await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: GROUP_COLOR });
}

async function attach(tabId) {
  if (attached.has(tabId)) {
    return;
  }
  try {
    await chrome.debugger.attach({ tabId }, DEBUGGER_PROTOCOL);
  } catch (error) {
    if (!/already attached/i.test(error.message)) {
      throw error;
    }
  }
  attached.add(tabId);
  await Promise.all(
    EVENT_DOMAINS.map((domain) => chrome.debugger.sendCommand({ tabId }, `${domain}.enable`)),
  );
}

chrome.debugger.onDetach.addListener((source) => attached.delete(source.tabId));

// Only these events leave the browser, and only the fields the bridge reads. Keys double as the allowlist.
const FORWARD = {
  "Runtime.consoleAPICalled": (params) => ({
    type: params.type,
    args: params.args.map(({ type, value, description }) => ({ type, value, description })),
  }),
  "Runtime.exceptionThrown": (params) => ({
    exceptionDetails: {
      text: params.exceptionDetails.text,
      exception: { description: params.exceptionDetails.exception?.description },
    },
  }),
  "Log.entryAdded": (params) => ({
    entry: { level: params.entry.level, text: params.entry.text, url: params.entry.url },
  }),
  "Network.requestWillBeSent": (params) => ({
    requestId: params.requestId,
    request: { method: params.request.method, url: params.request.url },
  }),
  "Network.responseReceived": (params) => ({
    requestId: params.requestId,
    response: { status: params.response.status },
  }),
  "Network.loadingFailed": (params) => ({
    requestId: params.requestId,
    errorText: params.errorText,
  }),
  "Page.javascriptDialogOpening": (params) => ({ type: params.type, message: params.message }),
};

chrome.debugger.onEvent.addListener((source, method, params) => {
  const slim = FORWARD[method];
  // Dialogs always go through: the bridge answers them, and an unanswered dialog freezes the tab.
  const kept = method !== "Page.javascriptDialogOpening" && (knownSettings?.blockLogs ?? true);
  if (slim && !kept) {
    send({ event: { tab: String(source.tabId), method, params: slim(params) } });
  }
});

async function grantedTabs() {
  const groups = await chrome.tabGroups.query({ title: GROUP_TITLE });
  const perGroup = await Promise.all(
    groups.map((group) => chrome.tabs.query({ groupId: group.id })),
  );
  return perGroup
    .flat()
    .map((tab) => ({ id: String(tab.id), type: "page", title: tab.title, url: tab.url }));
}

async function openTab() {
  const tab = await chrome.tabs.create({ url: "about:blank" });
  await grant(tab);
  await attach(tab.id);
  return { id: String(tab.id) };
}

const readHandoffs = async () => (await chrome.storage.session.get(HANDOFF_KEY))[HANDOFF_KEY] ?? {};
const writeHandoffs = (handoffs) => chrome.storage.session.set({ [HANDOFF_KEY]: handoffs });
const badge = (tabId, text) =>
  chrome.action.setBadgeText({ tabId, text }).catch(logFailure("badge"));

async function handle(message, entry) {
  const settings = await currentSettings();
  checkOp(message.op, settings);
  // Read-only: lets the agent explain a refusal and the user confirm what is in force.
  if (message.op === "rules") {
    return settings;
  }
  if (message.op === "tabs") {
    return grantedTabs();
  }
  if (message.op === "open") {
    return openTab();
  }
  const tabId = Number(message.tab);
  // Asked after the user may have closed the tab, so these come before the grant check.
  if (message.op === "handoffStatus") {
    return handoffStatus(await readHandoffs(), tabId);
  }
  if (message.op === "handoffEnd") {
    await writeHandoffs(endHandoff(await readHandoffs(), tabId));
    await badge(tabId, "");
    return "ended";
  }
  const tab = await grantedTab(tabId);
  if (!tab) {
    throw new Error(
      `tab ${message.tab} is not in the ${GROUP_TITLE} group; click the extension icon on it to grant access`,
    );
  }
  entry.site = hostOf(
    message.op === "cdp" && message.method === "Page.navigate" ? message.params?.url : tab.url,
  );
  checkAgentTurn(await readHandoffs(), tabId);
  if (message.op === "handoff") {
    await writeHandoffs(startHandoff(await readHandoffs(), tabId, message.message ?? ""));
    await badge(tabId, BADGE_TEXT);
    return "waiting";
  }
  if (message.op === "close") {
    await chrome.tabs.remove(tabId);
    return "closed";
  }
  if (message.op === "cdp") {
    guard(message.method, message.params, settings, tab.url || tab.pendingUrl || "about:blank");
    lastAction = { at: Date.now(), tab: String(tabId) };
    await attach(tabId);
    return chrome.debugger.sendCommand({ tabId }, message.method, message.params);
  }
  throw new Error(`unknown op ${message.op}`);
}

const RULES_MENU = "rules";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: RULES_MENU, title: "Open agent rules", contexts: ["action"] });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === RULES_MENU && tab) {
    void chrome.sidePanel.open({ windowId: tab.windowId }).catch(logFailure("open side panel"));
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const handoffs = await readHandoffs();
  if (handoffStatus(handoffs, tabId) === "waiting") {
    await writeHandoffs(tabClosed(handoffs, tabId));
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  const handoff = clickAction(await readHandoffs(), tab.id);
  if (handoff.consumed) {
    await writeHandoffs(handoff.handoffs);
    await badge(tab.id, "");
    return;
  }
  if (await grantedTab(tab.id)) {
    await chrome.debugger.detach({ tabId: tab.id }).catch(logFailure("detach"));
    await chrome.tabs.ungroup(tab.id);
  } else {
    await grant(tab);
  }
});

chrome.downloads.onCreated.addListener(async (item) => {
  if (
    Date.now() - lastAction.at > DOWNLOAD_BLOCK_WINDOW_MS ||
    !(await currentSettings()).blockDownloads
  ) {
    return;
  }
  await chrome.downloads.cancel(item.id).catch(logFailure("cancel download"));
  await chrome.downloads.erase({ id: item.id }).catch(logFailure("erase download"));
  audit({ at: Date.now(), action: "download", site: hostOf(item.url), outcome: "blocked" });
  send({
    event: {
      tab: lastAction.tab,
      method: "Browse.blocked",
      params: { text: `download cancelled: ${item.url}` },
    },
  });
});
