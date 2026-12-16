const CARD_ID = "__browse_handoff";
const BLUE = "#1a73e8";
const Z_INDEX_MAX = 2_147_483_647;
const HEX_RADIX = 16;
const UNICODE_ESCAPE_DIGITS = 4;

const quote = (value) =>
  JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(HEX_RADIX).padStart(UNICODE_ESCAPE_DIGITS, "0")}`,
  );

export function handoffCardScript(agent, message, continuesByItself) {
  const footer = continuesByItself
    ? `${agent} carries on by itself when you are done. If it does not, click the Alphonse bridge icon in the toolbar.`
    : "When you are done, click the Alphonse bridge icon in the toolbar.";
  return `(() => {
  if (window.top !== window) return 0;
  const draw = () => {
    if (document.getElementById(${quote(CARD_ID)})) return;
    const host = document.createElement("div");
    host.id = ${quote(CARD_ID)};
    host.style.cssText = "all:initial;position:fixed;right:20px;bottom:20px;z-index:${Z_INDEX_MAX}";
    const root = host.attachShadow({ mode: "closed" });
    const card = document.createElement("div");
    card.style.cssText = "max-width:340px;background:#fff;color:#202124;border:2px solid ${BLUE};border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.25);padding:14px 16px;font:14px/1.4 system-ui";
    const line = (text, css) => { const d = document.createElement("div"); d.textContent = text; d.style.cssText = css; card.append(d); };
    line(${quote(`Your turn: ${agent} is waiting`)}, "font-weight:600;color:${BLUE};margin-bottom:6px");
    line(${quote(message)}, "margin-bottom:8px");
    line("Site: " + location.host, "color:#5f6368;font-size:12px;margin-bottom:8px");
    line(${quote(footer)}, "font-weight:600");
    root.append(card);
    document.documentElement.appendChild(host);
  };
  if (document.documentElement && document.readyState !== "loading") draw();
  else document.addEventListener("DOMContentLoaded", draw, { once: true });
  return 1;
})()`;
}

export const REMOVE_CARD_SCRIPT = `document.getElementById(${quote(CARD_ID)})?.remove()`;
