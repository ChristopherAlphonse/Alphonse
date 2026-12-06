#!/usr/bin/env bun
/* oxlint-disable typescript/no-explicit-any -- DevTools payloads are untyped JSON */
// Zero-dependency browser driver for the user's real, signed-in Chrome: CLI -> local bridge -> extension -> DevTools. Same CLI for any agent that can run bash.
import { spawn } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { resolve } from "node:path";

const STATE = process.env.BROWSE_STATE ?? `${homedir()}/.cache/browse`;
const EVENTS = `${STATE}/events.jsonl`;
const BRIDGE_PIDFILE = `${STATE}/bridge.pid`;
const TOKEN = `${STATE}/bridge.token`;
const BRIDGE_PORT = Number(process.env.BROWSE_BRIDGE_PORT ?? 9223);
const addr = (proto: string, path = "") => `${proto}//127.0.0.1:${BRIDGE_PORT}${path}`;
type Target = {
  id: string;
  type: string;
  url: string;
  title: string;
};
type Send = <T = any>(method: string, params?: object) => Promise<T>;

async function bridgeCall(m: object): Promise<any> {
  const r = await fetch(addr("http:", "/rpc"), {
    method: "POST",
    headers: { authorization: `Bearer ${readFileSync(TOKEN, "utf8")}` },
    body: JSON.stringify(m),
  });
  const j = (await r.json()) as { result?: unknown; error?: string };
  if (j.error) {
    throw new Error(j.error);
  }
  return j.result;
}
const list = (): Promise<Target[]> => bridgeCall({ op: "tabs" });

// Commands on one tab. The extension keeps the tab attached, so DOM/Runtime object ids survive between calls.
const session = <T>(id: string, fn: (send: Send) => Promise<T>): Promise<T> =>
  fn((method, params = {}) => bridgeCall({ op: "cdp", tab: id, method, params }));

const cdp = <T>(id: string, method: string, params: object = {}) =>
  session(id, (s) => s<T>(method, params));

async function evalIn(send: Send, expression: string): Promise<unknown> {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    throw new Error(
      r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "page script failed",
    );
  }
  return r.result.value;
}
const js = (id: string, expression: string) => session(id, (s) => evalIn(s, expression));

async function waitLoaded(id: string) {
  for (let i = 0; i < 60; i++) {
    if ((await js(id, "document.readyState")) === "complete") {
      return;
    }
    await Bun.sleep(500);
  }
  throw new Error("page did not finish loading in 30s");
}

const q = JSON.stringify;
// "@3" is a ref handed out by `snapshot`/`find`; anything else is a CSS selector.
const css = (s: string) => (/^@\d+$/.test(s) ? `[data-browse-ref="${s.slice(1)}"]` : s);
const need = (s: string) =>
  `(() => { const e = document.querySelector(${q(css(s))}); if (!e) throw new Error("no match for ${s.replace(/"/g, "'")}"); return e; })()`;

// Visible "agent is working here" cue: glow border, top pill, and a labelled cursor that glides to the target. Fades 4s after the last command.
const overlayJs = (label: string, selector?: string) => `(() => {
  const ID = "__browse_overlay";
  let o = document.getElementById(ID);
  if (!o) {
    o = document.createElement("div");
    o.id = ID;
    o.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;box-shadow:inset 0 0 60px 8px rgba(217,119,87,.55);transition:opacity .4s";
    o.innerHTML = '<div style="position:absolute;top:0;left:50%;transform:translateX(-50%);background:#c15f3c;color:#fff;font:600 15px system-ui;padding:10px 22px;border-radius:0 0 14px 14px">Agent is working here</div>'
      + '<div id="__b_cur" style="position:absolute;left:50%;top:60%;transition:left .45s ease,top .45s ease"><svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l7 19 3-8 8-3z" fill="#fff" stroke="#c15f3c" stroke-width="2" stroke-linejoin="round"/></svg>'
      + '<div id="__b_lbl" style="position:absolute;left:18px;top:26px;background:#c15f3c;color:#fff;font:600 13px system-ui;padding:6px 12px;border-radius:12px;white-space:nowrap"></div></div>';
    document.documentElement.appendChild(o);
  }
  o.style.opacity = 1;
  o.querySelector("#__b_lbl").textContent = ${q(label)};
  const e = ${selector ? `document.querySelector(${q(css(selector))})` : "null"};
  if (e) { e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(), c = o.querySelector("#__b_cur"); c.style.left = r.left + r.width / 2 + "px"; c.style.top = r.top + r.height / 2 + "px"; }
  clearTimeout(window.__b_t);
  window.__b_t = setTimeout(() => { o.style.opacity = 0; }, 4000);
})()`;
const show = async (id: string, label: string, selector?: string) => {
  await js(id, overlayJs(label, selector)).catch(() => {});
  if (selector) {
    await Bun.sleep(500);
  }
};

// Interactive elements, each stamped with data-browse-ref so later commands can say "@N".
const snapshotJs = (filter: string) => `(() => {
  const f = ${q(filter.toLowerCase())};
  const sel = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[onclick],[contenteditable=""],[contenteditable=true]';
  window.__b_n = window.__b_n || 0;
  return [...document.querySelectorAll(sel)].flatMap((e) => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === "hidden" || e.type === "hidden") return [];
    const label = (e.getAttribute("aria-label") || e.innerText || e.placeholder || e.value || e.title || e.name || "").trim().replace(/\\s+/g, " ").slice(0, 70);
    if (f && !(label + " " + (e.getAttribute("href") || "")).toLowerCase().includes(f)) return [];
    if (!e.hasAttribute("data-browse-ref")) e.setAttribute("data-browse-ref", ++window.__b_n);
    const n = e.getAttribute("data-browse-ref");
    const kind = e.tagName.toLowerCase() + (e.type && e.tagName === "INPUT" ? "[" + e.type + "]" : "") + (e.disabled ? "(disabled)" : "");
    return ["@" + n + " " + kind + ' "' + label + '"' + (e.href ? " -> " + e.href : "")];
  }).join("\\n");
})()`;

const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: "Enter", vk: 13, text: "\r" },
  Tab: { code: "Tab", vk: 9 },
  Escape: { code: "Escape", vk: 27 },
  Backspace: { code: "Backspace", vk: 8 },
  Delete: { code: "Delete", vk: 46 },
  " ": { code: "Space", vk: 32, text: " " },
  ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowDown: { code: "ArrowDown", vk: 40 },
  ArrowLeft: { code: "ArrowLeft", vk: 37 },
  ArrowRight: { code: "ArrowRight", vk: 39 },
};

const readEvents = (tab: string, kinds: string[], pattern?: string) => {
  if (!existsSync(EVENTS)) {
    return "no events yet for this tab";
  }
  const re = pattern ? new RegExp(pattern, "i") : null;
  return readFileSync(EVENTS, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((e) => e.tab === tab && kinds.includes(e.kind) && (!re || re.test(e.text)))
    .slice(-100)
    .map((e) => e.text)
    .join("\n");
};

const logEvent = (tab: string, kind: string, text: string) =>
  appendFileSync(EVENTS, `${JSON.stringify({ tab, kind, text })}\n`);

// Turns raw DevTools events from one tab into console/net lines in events.jsonl. `reply` answers dialogs.
function logger(tab: string, reply: (method: string, params: object) => void) {
  const reqs = new Map<string, { method: string; url: string }>();
  return (method: string, p: any) => {
    if (method === "Runtime.consoleAPICalled") {
      logEvent(
        tab,
        "console",
        `[${p.type}] ${p.args.map((a: any) => a.value ?? a.description ?? a.type).join(" ")}`,
      );
    } else if (method === "Runtime.exceptionThrown") {
      logEvent(
        tab,
        "console",
        `[exception] ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`,
      );
    } else if (method === "Log.entryAdded") {
      logEvent(tab, "console", `[${p.entry.level}] ${p.entry.text} ${p.entry.url ?? ""}`);
    } else if (method === "Network.requestWillBeSent") {
      reqs.set(p.requestId, { method: p.request.method, url: p.request.url });
    } else if (method === "Network.responseReceived") {
      const r = reqs.get(p.requestId);
      if (r) {
        logEvent(tab, "net", `${r.method} ${p.response.status} ${r.url}`);
      }
    } else if (method === "Network.loadingFailed") {
      const r = reqs.get(p.requestId);
      if (r) {
        logEvent(tab, "net", `${r.method} FAILED(${p.errorText}) ${r.url}`);
      }
    } else if (method === "Page.javascriptDialogOpening") {
      // alert/beforeunload are accepted, confirm/prompt are dismissed: the safe answer to a question nobody asked.
      const accept = p.type === "alert" || p.type === "beforeunload";
      logEvent(
        tab,
        "console",
        `[dialog:${p.type}] ${p.message} -> ${accept ? "accepted" : "dismissed"}`,
      );
      reply("Page.handleJavaScriptDialog", { accept });
    }
  };
}

// A local relay. The extension dials in; the CLI posts commands. Web pages must never reach it.
async function bridge() {
  writeFileSync(BRIDGE_PIDFILE, String(process.pid));
  const token = randomUUID();
  writeFileSync(TOKEN, token);
  chmodSync(TOKEN, 0o600);
  writeFileSync(EVENTS, "");
  let extWs: { send(s: string): void } | null = null;
  let n = 0;
  const pending = new Map<number, [(v: unknown) => void, (e: Error) => void]>();
  const call = (m: object) =>
    new Promise<unknown>((ok, no) => {
      if (!extWs) {
        no(new Error("extension not connected; load browser/extension in Chrome (see SKILL.md)"));
        return;
      }
      const id = ++n;
      const timer = setTimeout(() => {
        pending.delete(id);
        no(new Error("extension did not answer in 30s"));
      }, 30_000);
      pending.set(id, [
        (v) => {
          clearTimeout(timer);
          ok(v);
        },
        (e) => {
          clearTimeout(timer);
          no(e);
        },
      ]);
      extWs.send(JSON.stringify({ id, ...m }));
    });
  const loggers = new Map<string, ReturnType<typeof logger>>();
  const forbid = (why: string) => new Response(why, { status: 403 });
  Bun.serve({
    hostname: "127.0.0.1",
    port: BRIDGE_PORT,
    async fetch(req, server) {
      if (req.headers.get("host") !== `127.0.0.1:${BRIDGE_PORT}`) {
        return forbid("bad host");
      }
      if (new URL(req.url).pathname === "/ping") {
        return new Response("ok");
      }
      const origin = req.headers.get("origin");
      const path = new URL(req.url).pathname;
      if (path === "/ext") {
        if (!origin?.startsWith("chrome-extension://")) {
          return forbid("extension only");
        }
        return server.upgrade(req) ? undefined : new Response("upgrade failed", { status: 400 });
      }
      if (origin) {
        return forbid("browser pages are not allowed");
      }
      if (req.headers.get("authorization") !== `Bearer ${token}`) {
        return new Response("unauthorized", { status: 401 });
      }
      const m = (await req.json()) as { op: string };
      if (m.op === "status") {
        return Response.json({ result: { ext: extWs !== null } });
      }
      return call(m).then(
        (result) => Response.json({ result }),
        (e) => Response.json({ error: e.message }),
      );
    },
    websocket: {
      open: (ws) => void (extWs = ws),
      close: () => void (extWs = null),
      message(_ws, data) {
        const m = JSON.parse(String(data));
        if (m.event) {
          const { tab, method, params } = m.event;
          if (!loggers.has(tab)) {
            loggers.set(
              tab,
              logger(
                tab,
                (mm, pp) => void call({ op: "cdp", tab, method: mm, params: pp }).catch(() => {}),
              ),
            );
          }
          loggers.get(tab)?.(method, params);
        } else if (m.id) {
          const w = pending.get(m.id);
          pending.delete(m.id);
          if (m.error) {
            w?.[1](new Error(m.error));
          } else {
            w?.[0](m.result);
          }
        }
      },
    },
  });
  await new Promise(() => {});
}

const alive = (file: string) => {
  try {
    process.kill(Number(readFileSync(file, "utf8")), 0);
    return true;
  } catch {
    return false;
  }
};
const background = (name: string) =>
  spawn(process.execPath, [process.argv[1], name], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  }).unref();

const [cmd, a, b, c] = process.argv.slice(2);

const commands: Record<string, () => Promise<unknown>> = {
  async launch() {
    for (let i = 0; i < 40; i++) {
      const s = await bridgeCall({ op: "status" }).catch(() => null);
      if (s?.ext) {
        return "bridge up, extension connected to your Chrome";
      }
      await Bun.sleep(250);
    }
    // One-time setup that Chrome will not let a script do: open the extensions page in the user's own Chrome and hand over the folder path.
    const folder = resolve(import.meta.dir, "../extension");
    if (process.platform === "darwin") {
      spawn("open", ["-a", "Google Chrome", `${"chrome:"}//extensions`], {
        stdio: "ignore",
      }).unref();
      const clip = spawn("pbcopy");
      clip.stdin.end(folder);
    }
    return `bridge up, but the extension is NOT connected. In your Chrome: turn on Developer mode, Load unpacked, choose ${folder} (copied to the clipboard on macOS; opened the extensions page for you). Do this once.`;
  },
  async bridge() {
    await bridge();
  },
  tabs: async () => (await list()).map((t) => `${t.id}\t${t.title}\t${t.url}`).join("\n"),
  async open() {
    // Blank tab first so event logging is attached before the page's own load traffic.
    const id = (await bridgeCall({ op: "open" })).id;
    await cdp(id, "Page.navigate", { url: a });
    await Bun.sleep(300);
    await waitLoaded(id);
    await show(id, "Opening page");
    return id;
  },
  async goto() {
    await cdp(a, "Page.navigate", { url: b });
    await Bun.sleep(300);
    await waitLoaded(a);
    await show(a, "Opening page");
    return "ok";
  },
  async text() {
    await show(a, "Reading page");
    return js(a, "document.body.innerText");
  },
  async snapshot() {
    await show(a, "Checking page");
    return js(a, snapshotJs(""));
  },
  async find() {
    await show(a, `Looking for "${b}"`);
    return js(a, snapshotJs(b));
  },
  async eval() {
    await show(a, "Running script");
    return js(a, b);
  },
  async click() {
    await show(a, "Clicking", b);
    return session(a, async (send) => {
      const { x, y } = (await evalIn(
        send,
        `(() => { const e = ${need(b)}; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
      )) as { x: number; y: number };
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", {
          type,
          x,
          y,
          button: "left",
          clickCount: type === "mouseMoved" ? 0 : 1,
        });
      }
      return "clicked";
    });
  },
  async type() {
    await show(a, "Typing", b);
    return session(a, async (send) => {
      await evalIn(
        send,
        `(() => { const e = ${need(b)}; e.focus(); if (e.select) e.select(); return 1; })()`,
      );
      await send("Input.insertText", { text: c });
      return "typed";
    });
  },
  async key() {
    const k = KEYS[b] ?? {
      code: `Key${b.toUpperCase()}`,
      vk: b.toUpperCase().charCodeAt(0),
      text: b,
    };
    await show(a, `Pressing ${b}`);
    return session(a, async (send) => {
      await send("Input.dispatchKeyEvent", {
        type: k.text ? "keyDown" : "rawKeyDown",
        key: b,
        code: k.code,
        windowsVirtualKeyCode: k.vk,
        text: k.text,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: b,
        code: k.code,
        windowsVirtualKeyCode: k.vk,
      });
      return "pressed";
    });
  },
  async scroll() {
    await show(a, "Scrolling");
    const moves: Record<string, string> = {
      down: "scrollBy(0, innerHeight * .8)",
      up: "scrollBy(0, -innerHeight * .8)",
      top: "scrollTo(0, 0)",
      bottom: "scrollTo(0, document.body.scrollHeight)",
    };
    const to = b ?? "down";
    return js(
      a,
      `${moves[to] ? `window.${moves[to]}` : `${need(to)}.scrollIntoView({ block: "center" })`}; Math.round(scrollY)`,
    );
  },
  async wait() {
    const ms = Number(b);
    if (ms) {
      return (await Bun.sleep(ms), "ok");
    }
    for (let i = 0; i < 30; i++) {
      if (await js(a, `!!document.querySelector(${q(css(b))})`)) {
        return "found";
      }
      await Bun.sleep(500);
    }
    throw new Error(`${b} did not appear in 15s`);
  },
  upload() {
    return session(a, async (send) => {
      const r = await send("Runtime.evaluate", { expression: need(b) });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description ?? "no match");
      }
      await send("DOM.setFileInputFiles", { objectId: r.result.objectId, files: [c] });
      return "uploaded";
    });
  },
  console: () => Promise.resolve(readEvents(a, ["console"], b)),
  network: () => Promise.resolve(readEvents(a, ["net"], b)),
  async shot() {
    if (c !== "--overlay") {
      await js(a, `document.getElementById("__browse_overlay")?.remove()`);
    }
    const { data } = await cdp<{ data: string }>(a, "Page.captureScreenshot", { format: "png" });
    await Bun.write(b, Buffer.from(data, "base64"));
    return b;
  },
  async resize() {
    await cdp(a, "Emulation.setDeviceMetricsOverride", {
      width: Number(b),
      height: Number(c),
      deviceScaleFactor: 1,
      mobile: false,
    });
    return "ok";
  },
  close() {
    return bridgeCall({ op: "close", tab: a });
  },
};

const run = commands[cmd];
if (run && cmd !== "bridge") {
  mkdirSync(STATE, { recursive: true });
  if (!alive(BRIDGE_PIDFILE)) {
    background("bridge");
    for (
      let i = 0;
      i < 40 &&
      !(await bridgeCall({ op: "status" }).then(
        () => true,
        () => false,
      ));
      i++
    ) {
      await Bun.sleep(100);
    }
  }
}
if (!run) {
  console.error(`usage: browse.ts <command>
  launch                     start the bridge and report whether the extension in your real Chrome is connected
  tabs | open URL | goto TAB URL | close TAB
  text TAB | snapshot TAB | find TAB TEXT      read page; snapshot/find print clickable "@N" refs
  click TAB SEL|@N | type TAB SEL|@N TEXT | key TAB KEY | scroll TAB down|up|top|bottom|SEL
  wait TAB SEL|MS | upload TAB SEL FILE | eval TAB JS | resize TAB W H
  console TAB [REGEX] | network TAB [REGEX] | shot TAB FILE [--overlay]`);
  process.exit(2);
}
try {
  const out = await run();
  if (out !== undefined) {
    console.log(typeof out === "string" ? out : JSON.stringify(out));
  }
} catch (e) {
  console.error(`error: ${String((e as Error).message).split("\n")[0]}`);
  process.exit(1);
}
