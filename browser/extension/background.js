import { guard } from "./policy.js";

// Relays DevTools commands from the local bridge to tabs in the "Agent" tab group. Nothing outside the group is readable.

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
let connecting = false;
let lastAction = { at: 0, tab: "" };

/** Fire-and-forget cleanup. A tab or download may already be gone, which is the outcome we wanted anyway, so log it and go on. */
const logFailure = (what) => (error) => {
  console.log(`${what}: ${error?.message ?? error}`);
  return null;
};

const send = (message) => {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
};

const bridgeReachable = () =>
  fetch(`${"http:"}//127.0.0.1:${BRIDGE_PORT}/ping`, { mode: "no-cors" }).then(
    () => true,
    () => false,
  );

async function answer(message) {
  try {
    send({ id: message.id, result: await handle(message) });
  } catch (error) {
    send({ id: message.id, error: String(error?.message ?? error) });
  }
}

async function connect() {
  if (connecting || (socket && socket.readyState <= WebSocket.OPEN)) {
    return;
  }
  connecting = true;
  try {
    // Probe first: a refused WebSocket is logged as an error on the extensions page, a refused fetch is not.
    if (await bridgeReachable()) {
      socket = new WebSocket(`${"ws:"}//127.0.0.1:${BRIDGE_PORT}/ext`);
      socket.onmessage = (event) => void answer(JSON.parse(event.data));
    }
  } finally {
    connecting = false;
  }
}

// These timers run as long as Chrome keeps this worker alive. The alarm wakes it again after Chrome stops it for being idle.
void connect();
setInterval(connect, RECONNECT_CHECK_MS);
setInterval(() => send({ ping: 1 }), KEEPALIVE_MS);
chrome.alarms.create(WAKE_ALARM, { periodInMinutes: WAKE_ALARM_PERIOD_MINUTES });
chrome.alarms.onAlarm.addListener(connect);

async function granted(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    return (
      tab.groupId !== NO_GROUP && (await chrome.tabGroups.get(tab.groupId)).title === GROUP_TITLE
    );
  } catch (error) {
    console.log(`tab ${tabId} is not granted: ${error?.message ?? error}`);
    return false;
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
  "Runtime.consoleAPICalled": (p) => ({
    type: p.type,
    args: p.args.map(({ type, value, description }) => ({ type, value, description })),
  }),
  "Runtime.exceptionThrown": (p) => ({
    exceptionDetails: {
      text: p.exceptionDetails.text,
      exception: { description: p.exceptionDetails.exception?.description },
    },
  }),
  "Log.entryAdded": (p) => ({
    entry: { level: p.entry.level, text: p.entry.text, url: p.entry.url },
  }),
  "Network.requestWillBeSent": (p) => ({
    requestId: p.requestId,
    request: { method: p.request.method, url: p.request.url },
  }),
  "Network.responseReceived": (p) => ({
    requestId: p.requestId,
    response: { status: p.response.status },
  }),
  "Network.loadingFailed": (p) => ({ requestId: p.requestId, errorText: p.errorText }),
  "Page.javascriptDialogOpening": (p) => ({ type: p.type, message: p.message }),
};

chrome.debugger.onEvent.addListener((source, method, params) => {
  const slim = FORWARD[method];
  if (slim) {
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

async function handle(message) {
  if (message.op === "tabs") {
    return grantedTabs();
  }
  if (message.op === "open") {
    return openTab();
  }
  const tabId = Number(message.tab);
  if (!(await granted(tabId))) {
    throw new Error(
      `tab ${message.tab} is not in the ${GROUP_TITLE} group; click the extension icon on it to grant access`,
    );
  }
  if (message.op === "close") {
    await chrome.tabs.remove(tabId);
    return "closed";
  }
  if (message.op === "cdp") {
    guard(message.method, message.params);
    lastAction = { at: Date.now(), tab: String(tabId) };
    await attach(tabId);
    return chrome.debugger.sendCommand({ tabId }, message.method, message.params);
  }
  throw new Error(`unknown op ${message.op}`);
}

chrome.action.onClicked.addListener(async (tab) => {
  if (await granted(tab.id)) {
    await chrome.debugger.detach({ tabId: tab.id }).catch(logFailure("detach"));
    await chrome.tabs.ungroup(tab.id);
  } else {
    await grant(tab);
  }
});

chrome.downloads.onCreated.addListener(async (item) => {
  if (Date.now() - lastAction.at > DOWNLOAD_BLOCK_WINDOW_MS) {
    return;
  }
  await chrome.downloads.cancel(item.id).catch(logFailure("cancel download"));
  await chrome.downloads.erase({ id: item.id }).catch(logFailure("erase download"));
  send({
    event: {
      tab: lastAction.tab,
      method: "Browse.blocked",
      params: { text: `download cancelled: ${item.url}` },
    },
  });
});
