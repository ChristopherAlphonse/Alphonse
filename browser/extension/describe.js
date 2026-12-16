const LABEL_LENGTH_MAX = 70;
const HEX_RADIX = 16;
const UNICODE_ESCAPE_DIGITS = 4;
const FIRST_CHAR = 0;

export const quoteForPage = (value) =>
  JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) =>
      `\\u${char.charCodeAt(FIRST_CHAR).toString(HEX_RADIX).padStart(UNICODE_ESCAPE_DIGITS, "0")}`,
  );

export const LABEL_FUNCTION = `(e) => {
  const tag = e.tagName.toLowerCase();
  const type = tag === "input" ? (e.getAttribute("type") || "text").toLowerCase() : "";
  const buttonLike = type === "submit" || type === "button" || type === "reset";
  const holdsTyping = tag === "input" || tag === "textarea" || tag === "select";
  const named =
    e.getAttribute("aria-label") ||
    (holdsTyping ? "" : e.innerText) ||
    (e.labels && e.labels[0] ? e.labels[0].innerText : "") ||
    e.placeholder ||
    (buttonLike ? e.value : "") ||
    e.title ||
    e.name ||
    "";
  const text = String(named).trim().replace(/\\s+/g, " ").slice(0, ${LABEL_LENGTH_MAX});
  const kind = tag + (type ? "[" + type + "]" : "") + (e.disabled ? "(disabled)" : "");
  return text ? kind + ' "' + text + '"' : kind;
}`;

export const describeScript = (selector) =>
  `(() => { const e = document.querySelector(${quoteForPage(selector)}); if (!e) throw new Error(${quoteForPage(`no match for ${selector}`)}); return (${LABEL_FUNCTION})(e); })()`;
