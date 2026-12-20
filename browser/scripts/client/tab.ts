import { agentName } from "./agent.ts";
import {
  CHALLENGE_POLLS,
  CHALLENGE_POLL_MS,
  COVER_POLLS,
  COVER_POLL_MS,
  CURSOR_SETTLE_MS,
  NAVIGATION_SETTLE_MS,
  PAGE_LOAD_POLLS,
  PAGE_LOAD_POLL_MS,
} from "../shared/config.ts";
import { challengeWarning, classifyChallenge, probeFrom, probeScript } from "./challenge.ts";
import {
  bridgeCall,
  evaluate,
  evaluateIn,
  ExtensionRefusal,
  type Send,
  TargetMissing,
} from "./client.ts";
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

async function clearPoint(send: Send, target: string): Promise<{ clickX: number; clickY: number }> {
  for (let poll = 1; ; poll++) {
    const point = record(await evaluateIn(send, page.pointFor(target)));
    if (field(point, "hidden") === true) {
      throw new Error(
        `${target} takes no space on the page, so a person could not click it; click its label or the control drawn in its place`,
      );
    }
    const [clickX, clickY] = [field(point, "x"), field(point, "y")];
    const coveredBy = field(point, "coveredBy");
    if (typeof clickX !== "number" || typeof clickY !== "number") {
      throw new Error(`could not find where to click ${target}`);
    }
    if (typeof coveredBy !== "string") {
      return { clickX, clickY };
    }
    if (poll >= COVER_POLLS) {
      throw new Error(
        `${target} is covered by ${coveredBy}, so a click would land there; close or click that first`,
      );
    }
    await sleep(COVER_POLL_MS);
  }
}

export async function clickIn(send: Send, target: string): Promise<void> {
  const { clickX, clickY } = await clearPoint(send, target);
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

const quietly =
  (what: string) =>
  (error: unknown): null => {
    const isExpected = error instanceof ExtensionRefusal || error instanceof TargetMissing;
    return isExpected ? null : logFailure(what)(error);
  };

export type Step = { doing: string; action: string };

export const announce = async (tab: string, action: string, target?: string): Promise<string> =>
  (await bridgeCall<string>({
    op: "intent",
    tab,
    action,
    ...(target ? { target: page.cssFor(target) } : {}),
  }).catch(quietly("activity log"))) ?? "";

export async function drawOverlay(tab: string, shown: string, target?: string): Promise<void> {
  await evaluate(tab, page.overlay(agent(), shown, target)).catch(quietly("overlay not shown"));
  if (target) {
    await sleep(CURSOR_SETTLE_MS);
  }
}

export async function show(tab: string, step: Step, target?: string): Promise<string> {
  const label = await announce(tab, step.action, target);
  await drawOverlay(tab, [step.doing, label].filter(Boolean).join(" "), target);
  return label || target || "";
}
