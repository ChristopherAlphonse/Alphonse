import { agentName } from "./agent.ts";
import {
  CHALLENGE_POLLS,
  CHALLENGE_POLL_MS,
  CURSOR_SETTLE_MS,
  NAVIGATION_SETTLE_MS,
  PAGE_LOAD_POLLS,
  PAGE_LOAD_POLL_MS,
} from "../shared/config.ts";
import { challengeWarning, classifyChallenge, probeFrom, probeScript } from "./challenge.ts";
import { evaluate, evaluateIn, type Send } from "./client.ts";
import { field, logFailure, record, sleep } from "../shared/util.ts";
import * as page from "./page.ts";

export const MS_PER_SECOND = 1000;
const MOUSE_STEPS = [
  { type: "mouseMoved", clickCount: 0 },
  { type: "mousePressed", clickCount: 1 },
  { type: "mouseReleased", clickCount: 1 },
] as const;

let cachedAgent: string | undefined;
export const agent = () => (cachedAgent ??= agentName());

export async function waitLoaded(tab: string): Promise<void> {
  await sleep(NAVIGATION_SETTLE_MS);
  for (let poll = 0; poll < PAGE_LOAD_POLLS; poll++) {
    if ((await evaluate(tab, "document.readyState")) === "complete") {
      return;
    }
    await sleep(PAGE_LOAD_POLL_MS);
  }
  throw new Error(
    `page did not finish loading in ${(PAGE_LOAD_POLLS * PAGE_LOAD_POLL_MS) / MS_PER_SECOND}s`,
  );
}

export async function clickIn(send: Send, target: string): Promise<void> {
  const center = record(await evaluateIn(send, page.centerOf(target)));
  const [clickX, clickY] = [field(center, "x"), field(center, "y")];
  if (typeof clickX !== "number" || typeof clickY !== "number") {
    throw new Error(`could not find where to click ${target}`);
  }
  for (const { type, clickCount } of MOUSE_STEPS) {
    await send("Input.dispatchMouseEvent", {
      type,
      // oxlint-disable-next-line id-length -- DevTools names this parameter x
      x: clickX,
      // oxlint-disable-next-line id-length -- DevTools names this parameter y
      y: clickY,
      button: "left",
      clickCount,
    });
  }
}

/** Warns on stderr, so `T=$(browse open URL)` still captures only the tab id. A check that clears by itself is waited out. */
export async function warnOnChallenge(tab: string): Promise<void> {
  for (let poll = 1; poll <= CHALLENGE_POLLS; poll++) {
    const challenge = classifyChallenge(probeFrom(await evaluate(tab, probeScript())));
    if (!challenge) {
      return;
    }
    if (challenge.kind !== "automatic" || poll === CHALLENGE_POLLS) {
      console.error(challengeWarning(tab, challenge));
      return;
    }
    await sleep(CHALLENGE_POLL_MS);
  }
}

export async function show(tab: string, label: string, target?: string): Promise<void> {
  await evaluate(tab, page.overlay(agent(), label, target)).catch(logFailure("overlay not shown"));
  if (target) {
    await sleep(CURSOR_SETTLE_MS);
  }
}
