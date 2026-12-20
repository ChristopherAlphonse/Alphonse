import { expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { REMOVE_CARD_SCRIPT, handoffCardScript } from ".././handoff-card.js";
// @ts-expect-error plain JS module shared with the extension
import { checkScript } from ".././policy.js";

const transpiles = (code: string) =>
  new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){return ${code}}`);

test("the handoff card shows any message as text, passes the script guard and transpiles", () => {
  const script: string = handoffCardScript(
    "Kiro",
    'Log in "here" </div><img src=x onerror=alert(1)>',
  );
  expect(script).not.toContain("innerHTML");
  expect(script).not.toContain("</div><img");
  expect(script).toContain("textContent");
  for (const code of [script, REMOVE_CARD_SCRIPT]) {
    expect(() => checkScript(code)).not.toThrow();
    expect(() => transpiles(code)).not.toThrow();
  }
});

test("the card says the agent carries on by itself only when the handoff watches the page", () => {
  expect(handoffCardScript("Kiro", "Log in", { continuesByItself: true })).toContain(
    "Kiro carries on by itself",
  );
  expect(handoffCardScript("Kiro", "Log in")).not.toContain("carries on by itself");
});

test("the card draws once per page, waits for the document, and stays out of frames", () => {
  const script: string = handoffCardScript("Kiro", "Log in", { continuesByItself: true });
  expect(script).toContain("window.top !== window");
  expect(script).toContain("DOMContentLoaded");
  expect(script).toContain('attachShadow({ mode: "closed" })');
});
