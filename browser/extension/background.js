// Relays DevTools commands from the local bridge to tabs in the "Agent" tab group. Nothing outside the group is readable.
const PORT = 9223;
const GROUP = "Agent";
const attached = new Set();
let ws;

const send = (o) => ws?.readyState === 1 && ws.send(JSON.stringify(o));

const reachable = () =>
  fetch(`${"http:"}//127.0.0.1:${PORT}/ping`, { mode: "no-cors" }).then(
    () => true,
    () => false,
  );

let connecting = false;
async function connect() {
  if (connecting || (ws && ws.readyState <= 1)) return;
  connecting = true;
  try {
    // Probe first: a refused WebSocket is logged as an error on the extensions page, a refused fetch is not.
    if (!(await reachable())) return;
    ws = new WebSocket(`${"ws:"}//127.0.0.1:${PORT}/ext`);
    ws.onmessage = async (e) => {
      const m = JSON.parse(e.data);
      try {
        send({ id: m.id, result: await handle(m) });
      } catch (err) {
        send({ id: m.id, error: String(err.message ?? err) });
      }
    };
  } finally {
    connecting = false;
  }
}
connect();
setInterval(connect, 2000);
setInterval(() => send({ ping: 1 }), 20000);
chrome.alarms.create("wake", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);

async function granted(tabId) {
  try {
    const t = await chrome.tabs.get(tabId);
    return t.groupId >= 0 && (await chrome.tabGroups.get(t.groupId)).title === GROUP;
  } catch {
    return false;
  }
}

async function grant(tab) {
  const [g] = await chrome.tabGroups.query({ title: GROUP, windowId: tab.windowId });
  const groupId = await chrome.tabs.group(
    g
      ? { tabIds: tab.id, groupId: g.id }
      : { tabIds: tab.id, createProperties: { windowId: tab.windowId } },
  );
  await chrome.tabGroups.update(groupId, { title: GROUP, color: "orange" });
}

async function attach(tabId) {
  if (attached.has(tabId)) {
    return;
  }
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (e) {
    if (!/already attached/i.test(e.message)) {
      throw e;
    }
  }
  attached.add(tabId);
  // Once per attach only: enabling a domain blocks while a JS dialog is open, and the dialog reply goes through here.
  for (const d of ["Runtime", "Network", "Log", "Page"]) {
    await chrome.debugger.sendCommand({ tabId }, `${d}.enable`);
  }
}

chrome.debugger.onDetach.addListener((s) => attached.delete(s.tabId));

const WANT = new Set([
  "Runtime.consoleAPICalled",
  "Runtime.exceptionThrown",
  "Log.entryAdded",
  "Network.requestWillBeSent",
  "Network.responseReceived",
  "Network.loadingFailed",
  "Page.javascriptDialogOpening",
]);
chrome.debugger.onEvent.addListener((src, method, p) => {
  if (!WANT.has(method)) return;
  const params =
    method === "Network.requestWillBeSent"
      ? { requestId: p.requestId, request: { method: p.request.method, url: p.request.url } }
      : method === "Network.responseReceived"
        ? { requestId: p.requestId, response: { status: p.response.status } }
        : p;
  send({ event: { tab: String(src.tabId), method, params } });
});

async function handle(m) {
  if (m.op === "tabs") {
    const groups = new Set((await chrome.tabGroups.query({ title: GROUP })).map((g) => g.id));
    return (await chrome.tabs.query({}))
      .filter((t) => groups.has(t.groupId))
      .map((t) => ({ id: String(t.id), type: "page", title: t.title, url: t.url }));
  }
  if (m.op === "open") {
    const t = await chrome.tabs.create({ url: "about:blank" });
    await grant(t);
    await attach(t.id);
    return { id: String(t.id) };
  }
  const tabId = Number(m.tab);
  if (!(await granted(tabId))) {
    throw new Error(
      `tab ${m.tab} is not in the ${GROUP} group; click the extension icon on it to grant access`,
    );
  }
  if (m.op === "close") {
    await chrome.tabs.remove(tabId);
    return "closed";
  }
  if (m.op === "cdp") {
    await attach(tabId);
    return chrome.debugger.sendCommand({ tabId }, m.method, m.params);
  }
  throw new Error(`unknown op ${m.op}`);
}

chrome.action.onClicked.addListener(async (tab) => {
  if (await granted(tab.id)) {
    await chrome.debugger.detach({ tabId: tab.id }).catch(() => {});
    await chrome.tabs.ungroup(tab.id);
  } else {
    await grant(tab);
  }
});
