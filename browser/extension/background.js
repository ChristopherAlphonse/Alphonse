import {
  BADGE_TEXT,
  HANDOFF_KEY,
  checkAgentTurn,
  clickAction,
  endHandoff,
  handoffEntry,
  handoffStatus,
  observePage,
  startHandoff,
  tabClosed,
  waitsForPage,
} from "./handoff.js";
import { REMOVE_CARD_SCRIPT, handoffCardScript } from "./handoff-card.js";
import { describeScript } from "./describe.js";
import { AUDIT_KEY, appendAudit, hostOf } from "./audit.js";
import { ExtensionHandshake } from "./pairing.js";
import {
  POPUPS_KEY,
  RequestLog,
  bodyAnswer,
  forgetPopup,
  framesOf,
  grantPopup,
  isPopupGranted,
} from "./developer.js";
import {
  checkOp,
  checkScript,
  checkTarget,
  guard,
  popupAllowed,
  resolveSettings,
} from "./policy.js";
import { parseCommand } from "./schema.js";

const ACTION_LENGTH_MAX = 80;
const INTENT_LENGTH_MAX = 160;
const READABLE_OPS = {
  tabs: "list agent tabs",
  rules: "read the rules",
  open: "open a new tab",
  close: "close the tab",
  handoff: "hand the tab to the user",
  handoffStatus: "wait for the user",
  handoffEnd: "take the tab back",
  body: "read a response body",
  frames: "list frames",
  frameEval: "run a script in a frame",
};
const ISOLATED_WORLD = "alphonse-agent";
const requestLog = new RequestLog();
const BRIDGE_PORT = 9223;
const GROUP_TITLE = "Agent";
const GROUP_COLOR = "blue";
const DEBUGGER_PROTOCOL = "1.3";
const EVENT_DOMAINS = ["Runtime", "Network", "Log", "Page"];
const RECONNECT_CHECK_MS = 2000;
const HANDSHAKE_DEADLINE_MS = 10_000;
const KEEPALIVE_MS = 20_000;
const WAKE_ALARM = "wake";
const WAKE_ALARM_PERIOD_MINUTES = 0.5;
const DOWNLOAD_BLOCK_WINDOW_MS = 8000;
const NO_GROUP = -1;
const ACTION_TITLE = "Give or take back agent access to this tab";
const HANDOFF_TITLE = "Click when you are done: hand the tab back to the agent";
const DEFAULT_AGENT = "The agent";

const attached = new Set();
let socket = null;
let trustedSocket = null;
let connecting = false;
let lastAction = { at: 0, tab: "" };
let knownSettings = null;

const logFailure = (what) => (error) => {
  console.log(`${what}: ${error?.message ?? error}`);
  return null;
};

const send = (message) => {
  const isTrustedAndOpen =
    socket && socket === trustedSocket && socket.readyState === WebSocket.OPEN;
  if (isTrustedAndOpen) {
    socket.send(JSON.stringify(message));
  }
};

const pairingState = () => chrome.storage.local.get(["pairKey", "pairCode"]);
const setStatus = (pairStatus) => chrome.storage.local.set({ pairStatus });

async function currentSettings() {
  const [{ settings }, managed] = await Promise.all([
    chrome.storage.local.get("settings"),
    chrome.storage.managed.get().catch(logFailure("managed policy")),
  ]);
  knownSettings = resolveSettings(settings, managed ?? {});
  return knownSettings;
}

let auditWrites = Promise.resolve();
function audit(entry) {
  auditWrites = auditWrites
    .then(async () => {
      const { [AUDIT_KEY]: entries } = await chrome.storage.local.get(AUDIT_KEY);
      return chrome.storage.local.set({ [AUDIT_KEY]: appendAudit(entries, entry) });
    })
    .catch(logFailure("audit"));
}

async function forgetCode(code) {
  const { pairCode } = await chrome.storage.local.get("pairCode");
  if (code && pairCode === code) {
    await chrome.storage.local.remove("pairCode");
  }
}

async function onHandshake(ws, handshake, message) {
  const step = await handshake.onMessage(message);
  if (handshake.codeSpent) {
    await forgetCode(handshake.code);
  }
  if (step.send) {
    ws.send(JSON.stringify(step.send));
  }
  if (step.fail) {
    await setStatus(step.fail);
    await forgetCode(handshake.code);
    ws.close();
    return;
  }
  if (step.trusted) {
    if (step.newKey) {
      await chrome.storage.local.set({ pairKey: step.newKey });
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

async function answer(message) {
  const entry = {
    at: Date.now(),
    action: String(message?.method ?? READABLE_OPS[message?.op] ?? message?.op).slice(
      0,
      ACTION_LENGTH_MAX,
    ),
    site: "",
    outcome: "allowed",
    tab: typeof message?.tab === "string" ? message.tab : "",
    ...(message?.op === "cdp" ? { step: true } : {}),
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
  const isSocketLive = socket && socket.readyState <= WebSocket.OPEN;
  if (connecting || isSocketLive) {
    return;
  }
  connecting = true;
  try {
    const { pairKey, pairCode } = await pairingState();
    const canConnect = (pairKey || pairCode) && (await bridgeReachable());
    if (canConnect) {
      const ws = new WebSocket(`${"ws:"}//127.0.0.1:${BRIDGE_PORT}/ext`);
      const handshake = new ExtensionHandshake({ key: pairKey, code: pairCode });
      let queue = Promise.resolve();
      ws.onmessage = (event) => {
        queue = queue
          .then(() => {
            const message = JSON.parse(event.data);
            return ws === trustedSocket ? answer(message) : onHandshake(ws, handshake, message);
          })
          .catch(logFailure("bridge message"));
      };
      const deadline = setTimeout(() => {
        if (ws !== trustedSocket) {
          void setStatus("the bridge did not finish the handshake in time");
          ws.close();
        }
      }, HANDSHAKE_DEADLINE_MS);
      ws.onclose = (event) => {
        clearTimeout(deadline);
        const pairingCutShort = handshake.codeSpent && ws !== trustedSocket;
        if (pairingCutShort) {
          void setStatus(event.reason || "pairing did not finish: run `browse pair` again");
        }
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
  const settingsChanged = area === "managed" || changes.settings;
  if (settingsChanged) {
    void currentSettings();
  }
  const forgotten = changes.pairKey && !changes.pairKey.newValue;
  const pairingChanged = changes.pairCode?.newValue || forgotten;
  if (pairingChanged) {
    socket?.close();
    void connect();
  }
});

void connect();
void currentSettings();
setInterval(connect, RECONNECT_CHECK_MS);
setInterval(() => send({ ping: 1 }), KEEPALIVE_MS);
chrome.alarms.create(WAKE_ALARM, { periodInMinutes: WAKE_ALARM_PERIOD_MINUTES });
chrome.alarms.onAlarm.addListener(connect);

const readPopups = async () => (await chrome.storage.session.get(POPUPS_KEY))[POPUPS_KEY] ?? {};
const writePopups = (grants) => chrome.storage.session.set({ [POPUPS_KEY]: grants });

async function grantedTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const inGroup =
      tab.groupId !== NO_GROUP && (await chrome.tabGroups.get(tab.groupId)).title === GROUP_TITLE;
    if (inGroup) {
      return tab;
    }
    const popup = isPopupGranted(await readPopups(), tabId);
    return popupAllowed(await currentSettings(), { openerGranted: popup }) ? tab : null;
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
  if (method === "Network.requestWillBeSent") {
    requestLog.remember(source.tabId, params.requestId, params.request.url);
  }
  const slim = FORWARD[method];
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
  const popups = popupAllowed(await currentSettings(), { openerGranted: true })
    ? await Promise.all(
        Object.keys(await readPopups()).map((id) => chrome.tabs.get(Number(id)).catch(() => null)),
      )
    : [];
  const tabs = new Map([...perGroup.flat(), ...popups.filter(Boolean)].map((tab) => [tab.id, tab]));
  return [...tabs.values()].map((tab) => ({
    id: String(tab.id),
    type: "page",
    title: tab.title,
    url: tab.url,
  }));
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
const actionTitle = (tabId, title) =>
  chrome.action.setTitle({ tabId, title }).catch(logFailure("action title"));

const cardFor = (handoff) =>
  handoffCardScript(handoff.agent || DEFAULT_AGENT, handoff.message, {
    continuesByItself: Boolean(handoff.untilGone || handoff.untilUrl),
  });

const evaluateInTab = (tabId, expression) =>
  chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression });

async function markWaiting(tabId) {
  await badge(tabId, BADGE_TEXT);
  await actionTitle(tabId, HANDOFF_TITLE);
}

async function showHandoff(tabId) {
  const handoff = handoffEntry(await readHandoffs(), tabId);
  if (handoff?.state !== "waiting") {
    return;
  }
  await markWaiting(tabId);
  await attach(tabId);
  const source = cardFor(handoff);
  const added = await chrome.debugger
    .sendCommand({ tabId }, "Page.addScriptToEvaluateOnNewDocument", { source })
    .catch(logFailure("handoff card for new pages"));
  await evaluateInTab(tabId, source).catch(logFailure("handoff card"));
  const handoffs = await readHandoffs();
  const current = handoffEntry(handoffs, tabId);
  if (added?.identifier && current) {
    await writeHandoffs({ ...handoffs, [String(tabId)]: { ...current, card: added.identifier } });
  }
}

async function hideHandoff(tabId) {
  await badge(tabId, "");
  await actionTitle(tabId, ACTION_TITLE);
  const handoffs = await readHandoffs();
  const current = handoffEntry(handoffs, tabId);
  if (current?.card) {
    await chrome.debugger
      .sendCommand({ tabId }, "Page.removeScriptToEvaluateOnNewDocument", {
        identifier: current.card,
      })
      .catch(logFailure("remove handoff card for new pages"));
    const rest = { ...current };
    delete rest.card;
    await writeHandoffs({ ...handoffs, [String(tabId)]: rest });
  }
  if (attached.has(tabId)) {
    await evaluateInTab(tabId, REMOVE_CARD_SCRIPT).catch(logFailure("remove handoff card"));
  }
}

async function pageState(tabId, selector) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!selector) {
      return { url: tab.url };
    }
    await attach(tabId);
    const { root } = await chrome.debugger.sendCommand({ tabId }, "DOM.getDocument", {
      depth: 0,
    });
    const { nodeId } = await chrome.debugger.sendCommand({ tabId }, "DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    const present = nodeId > 0;
    const settled = tab.status === "complete";
    return { url: tab.url, ...(present || settled ? { present } : {}) };
  } catch (error) {
    console.log(`could not read tab ${tabId} during a handoff: ${error?.message ?? error}`);
    return null;
  }
}

async function checkHandoff(tabId) {
  const handoffs = await readHandoffs();
  if (!waitsForPage(handoffs, tabId)) {
    return handoffStatus(handoffs, tabId);
  }
  const page = await pageState(tabId, handoffEntry(handoffs, tabId).untilGone);
  if (!page) {
    return handoffStatus(handoffs, tabId);
  }
  const observed = observePage(await readHandoffs(), tabId, page);
  await writeHandoffs(observed.handoffs);
  if (observed.finished) {
    await hideHandoff(tabId);
  }
  return handoffStatus(observed.handoffs, tabId);
}

async function describeTarget(tabId, selector) {
  await attach(tabId);
  const outcome = await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", {
    expression: describeScript(selector),
    returnByValue: true,
  });
  if (outcome.exceptionDetails) {
    const reason = outcome.exceptionDetails.exception?.description ?? outcome.exceptionDetails.text;
    const [firstLine] = String(reason ?? "could not describe the element").split("\n");
    throw new Error(firstLine);
  }
  return String(outcome.result?.value ?? "");
}

async function checkSelector(tabId, selector) {
  await attach(tabId);
  const { root } = await chrome.debugger.sendCommand({ tabId }, "DOM.getDocument", { depth: 0 });
  try {
    await chrome.debugger.sendCommand({ tabId }, "DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
  } catch {
    throw new Error(`refused: "${selector}" is not a CSS selector the page accepts`);
  }
}

const TAB_FREE_OPS = {
  rules: ({ settings }) => settings,
  tabs: () => grantedTabs(),
  open: () => openTab(),
  handoffStatus: ({ tabId }) => checkHandoff(tabId),
  async handoffEnd({ tabId }) {
    await hideHandoff(tabId);
    await writeHandoffs(endHandoff(await readHandoffs(), tabId));
    return "ended";
  },
};

async function grantedFrames({ settings, tabId, pageUrl }) {
  checkTarget(pageUrl, settings);
  await attach(tabId);
  return framesOf(await chrome.debugger.sendCommand({ tabId }, "Page.getFrameTree"));
}

const GRANTED_OPS = {
  async handoff({ message, tabId }) {
    if (message.untilGone) {
      await checkSelector(tabId, message.untilGone);
    }
    const started = startHandoff(await readHandoffs(), tabId, message.message ?? "", Date.now(), {
      gone: message.untilGone,
      url: message.untilUrl,
    });
    const handoff = handoffEntry(started, tabId);
    await writeHandoffs({
      ...started,
      [String(tabId)]: { ...handoff, agent: message.agent ?? "" },
    });
    await showHandoff(tabId);
    return "waiting";
  },
  async close({ tabId }) {
    await chrome.tabs.remove(tabId);
    return "closed";
  },
  async intent({ message, entry, settings, tabId, pageUrl }) {
    checkTarget(pageUrl, settings);
    entry.intent = true;
    entry.action = message.action.slice(0, INTENT_LENGTH_MAX);
    const label = message.target ? await describeTarget(tabId, message.target) : "";
    entry.action = [message.action, label].filter(Boolean).join(" ").slice(0, INTENT_LENGTH_MAX);
    return label;
  },
  async body({ message, entry, settings, tabId, pageUrl }) {
    checkTarget(pageUrl, settings);
    const request = requestLog.latest(tabId, message.match);
    if (!request) {
      throw new Error(
        `no request in tab ${message.tab} has "${message.match}" in its URL; reload the page while the tab is granted`,
      );
    }
    checkTarget(request.url, settings);
    entry.site = hostOf(request.url);
    await attach(tabId);
    const { requestId } = request;
    return bodyAnswer(
      request.url,
      await chrome.debugger.sendCommand({ tabId }, "Network.getResponseBody", { requestId }),
    );
  },
  frames: grantedFrames,
  async frameEval(context) {
    const { message, entry, settings, tabId } = context;
    const frames = await grantedFrames(context);
    const frame = frames.find((candidate) => candidate.id === message.frame);
    if (!frame) {
      throw new Error(`no frame ${message.frame} in tab ${message.tab}; run frames again`);
    }
    checkTarget(frame.url, settings);
    if (settings.guardScripts) {
      checkScript(message.expression);
    }
    entry.site = hostOf(frame.url);
    lastAction = { at: Date.now(), tab: String(tabId) };
    const world = await chrome.debugger.sendCommand({ tabId }, "Page.createIsolatedWorld", {
      frameId: frame.id,
      worldName: ISOLATED_WORLD,
    });
    return chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", {
      expression: message.expression,
      contextId: world.executionContextId,
      awaitPromise: true,
      returnByValue: true,
    });
  },
  async cdp({ message, settings, tabId, pageUrl }) {
    guard(message.method, message.params, settings, pageUrl);
    lastAction = { at: Date.now(), tab: String(tabId) };
    await attach(tabId);
    return chrome.debugger.sendCommand({ tabId }, message.method, message.params);
  },
};

async function handle(message, entry) {
  const settings = await currentSettings();
  checkOp(message.op, settings);
  const context = { message, entry, settings, tabId: Number(message.tab) };
  if (Object.hasOwn(TAB_FREE_OPS, message.op)) {
    return TAB_FREE_OPS[message.op](context);
  }
  const tab = await grantedTab(context.tabId);
  if (!tab) {
    throw new Error(
      `tab ${message.tab} is not in the ${GROUP_TITLE} group; click the extension icon on it to grant access`,
    );
  }
  const isNavigation = message.op === "cdp" && message.method === "Page.navigate";
  entry.site = hostOf(isNavigation ? message.params?.url : tab.url);
  checkAgentTurn(await readHandoffs(), context.tabId);
  if (!Object.hasOwn(GRANTED_OPS, message.op)) {
    throw new Error(`unknown op ${message.op}`);
  }
  return GRANTED_OPS[message.op]({
    ...context,
    pageUrl: tab.url || tab.pendingUrl || "about:blank",
  });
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

chrome.tabs.onCreated.addListener(async (tab) => {
  if (tab.openerTabId === undefined) {
    return;
  }
  const opener = await grantedTab(tab.openerTabId);
  if (!popupAllowed(await currentSettings(), { openerGranted: Boolean(opener) })) {
    return;
  }
  await writePopups(grantPopup(await readPopups(), tab.id, tab.openerTabId));
  await grant(tab).catch(logFailure("group popup"));
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  requestLog.forgetTab(tabId);
  const popups = await readPopups();
  if (isPopupGranted(popups, tabId)) {
    await writePopups(forgetPopup(popups, tabId));
  }
  await writeHandoffs(tabClosed(await readHandoffs(), tabId));
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  const pageChanged = changeInfo.status || changeInfo.url;
  if (!pageChanged) {
    return;
  }
  const handoff = handoffEntry(await readHandoffs(), tabId);
  if (handoff?.state !== "waiting") {
    return;
  }
  await markWaiting(tabId);
  if (changeInfo.status === "complete" && attached.has(tabId)) {
    await evaluateInTab(tabId, cardFor(handoff)).catch(logFailure("handoff card"));
  }
});

chrome.tabs.onReplaced.addListener(async (addedTabId, removedTabId) => {
  const handoffs = await readHandoffs();
  const moved = handoffEntry(handoffs, removedTabId);
  if (moved?.state !== "waiting") {
    return;
  }
  const rest = { ...handoffs, [String(addedTabId)]: { ...moved, card: undefined } };
  delete rest[String(removedTabId)];
  await writeHandoffs(rest);
  await showHandoff(addedTabId);
});

chrome.action.onClicked.addListener(async (tab) => {
  const before = await readHandoffs();
  const handoff = clickAction(before, tab.id);
  if (handoff.consumed) {
    if (handoff.handoffs !== before) {
      await writeHandoffs(handoff.handoffs);
      await hideHandoff(tab.id);
    }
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
  const followsAgentAction = Date.now() - lastAction.at <= DOWNLOAD_BLOCK_WINDOW_MS;
  if (!followsAgentAction) {
    return;
  }
  if (!(await currentSettings()).blockDownloads) {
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
