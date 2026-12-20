import { arg, intArg } from "./args.ts";
import { bridgeCall, evaluate, ExtensionRefusal } from "../client/client.ts";
import {
  BASELINE_DIR,
  HANDOFF_OUTAGE_MAX_MS,
  HANDOFF_POLL_MS,
  HANDOFF_TIMEOUT_S,
  TOUR_POLL_MS,
  TOUR_WAIT_MS,
} from "../shared/config.ts";
import { MS_PER_SECOND, waitLoaded } from "../client/tab.ts";
import { logFailure, sleep } from "../shared/util.ts";
import * as page from "../client/page.ts";
import { fingerprintScript, pagePrintFrom, type PagePrint } from "../client/changes.ts";
import {
  presenceScript,
  stepAfterNavigation,
  tourScript,
  tourStateFrom,
  tourWaitScript,
  type Tour,
} from "../client/tour.ts";

export const NEXT_ARG = 1;
export const NOT_FOUND = -1;
export const SINGULAR_COUNT = 1;

export const LOGIN_FIELD = 'input[type="password"]';

export function flagValue(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === NOT_FOUND ? undefined : arg(args, at + NEXT_ARG, name);
}

export const handoffSeconds = (args: string[]): number => {
  const at = args.indexOf("--timeout");
  return at === NOT_FOUND ? HANDOFF_TIMEOUT_S : intArg(args, at + NEXT_ARG, "--timeout");
};

export function handoffUntil(args: string[]): { untilGone?: string; untilUrl?: string } {
  const untilGone = args.includes("--login") ? LOGIN_FIELD : flagValue(args, "--until-gone");
  const untilUrl = flagValue(args, "--until-url");
  return { ...(untilGone ? { untilGone } : {}), ...(untilUrl ? { untilUrl } : {}) };
}

export async function waitForUser(tab: string, seconds: number): Promise<string> {
  let failingSince: number | undefined;
  for (let waited = 0; waited < seconds * MS_PER_SECOND; waited += HANDOFF_POLL_MS) {
    const state = await bridgeCall<string>({ op: "handoffStatus", tab }).catch((error: unknown) => {
      failingSince ??= Date.now();
      if (Date.now() - failingSince > HANDOFF_OUTAGE_MAX_MS) {
        throw error;
      }
      return "unreachable";
    });
    if (state !== "unreachable") {
      failingSince = undefined;
    }
    if (state === "continued") {
      await bridgeCall({ op: "handoffEnd", tab });
      return "continued: the user is done; the tab is back with the agent";
    }
    if (state === "closed") {
      await bridgeCall({ op: "handoffEnd", tab });
      throw new Error("the user closed the tab instead of finishing");
    }
    if (state === "none") {
      return "continued: nothing was waiting on this tab; it is with the agent";
    }
    await sleep(HANDOFF_POLL_MS);
  }
  throw new Error(
    `still with the user after ${seconds}s; the tab stays theirs. Run \`browse handoff-wait ${tab}\` to keep waiting`,
  );
}

export const BASELINE_NAME = /^[\w.-]{1,64}$/;
export const NO_MARK_FLAG = "--no-mark";
export const DEFAULT_TOUR_TITLE = "Walkthrough";
export const STEP_NUMBER_OFFSET = 1;
export const NEXT_STEP = 1;

export function baselineFile(name: string): string {
  if (!BASELINE_NAME.test(name)) {
    throw new Error(`a baseline name uses letters, digits, ".", "-" and "_", got "${name}"`);
  }
  return `${BASELINE_DIR}/${name}.json`;
}

export const parseJson = (raw: string): unknown => JSON.parse(raw);

export const pagePrint = async (tab: string): Promise<PagePrint> =>
  pagePrintFrom(await evaluate(tab, fingerprintScript()));

export function comparisonNotes(before: PagePrint, after: PagePrint): string[] {
  const notes: string[] = [];
  if (before.width !== after.width) {
    notes.push(
      `note: the page is ${after.width}px wide now and was ${before.width}px for the baseline, so sizes can differ for that reason alone; \`resize TAB ${before.width} <height>\` matches it`,
    );
  }
  if (before.truncated || after.truncated) {
    notes.push(
      "note: the page has more elements than a fingerprint keeps; only the first ones were compared",
    );
  }
  return notes;
}

export const stepCount = (count: number): string =>
  `${count} step${count === SINGULAR_COUNT ? "" : "s"}`;

export async function resumeTour(
  tab: string,
  tour: Tour,
  last: { step: number; clicked: boolean },
): Promise<number> {
  await waitLoaded(tab).catch(logFailure("page load"));
  const targets = [last.step, last.step + NEXT_STEP].map(
    (index) => tour.steps[index]?.target ?? page.NO_TARGET,
  );
  const present = await evaluate(tab, presenceScript(targets));
  const [current = true, next = false] = Array.isArray(present)
    ? present.map((item: unknown) => item === true)
    : [];
  const step = stepAfterNavigation(last, {
    current,
    next: next && last.step + NEXT_STEP < tour.steps.length,
  });
  if (step < tour.steps.length) {
    await evaluate(tab, tourScript({ ...tour, start: step }));
  }
  return step;
}

export async function followTour(tab: string, tour: Tour, seconds: number): Promise<string> {
  const total = tour.steps.length;
  const finished = `finished: the user went through all ${stepCount(total)}`;
  const deadline = Date.now() + seconds * MS_PER_SECOND;
  let last = { step: tour.start, clicked: false };
  let failingSince: number | undefined;
  while (Date.now() < deadline) {
    let raw: unknown;
    try {
      raw = await evaluate(tab, tourWaitScript(Math.min(TOUR_WAIT_MS, deadline - Date.now())));
      failingSince = undefined;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failingSince ??= Date.now();
      const isBlocked = error instanceof ExtensionRefusal && error.kind === "blocked";
      const isGivingUp = isBlocked || Date.now() - failingSince > HANDOFF_OUTAGE_MAX_MS;
      if (isGivingUp) {
        throw new Error(
          `the walkthrough stopped following the page at step ${last.step + STEP_NUMBER_OFFSET} of ${total}: ${message}`,
          { cause: error },
        );
      }
      await sleep(TOUR_POLL_MS);
      continue;
    }
    const state = tourStateFrom(raw);
    if (state && state.id !== tour.id) {
      return `replaced: another walkthrough took over at step ${last.step + STEP_NUMBER_OFFSET} of ${total}`;
    }
    if (state?.status === "done") {
      return finished;
    }
    if (state?.status === "closed") {
      return `closed: the user closed the walkthrough at step ${state.step + STEP_NUMBER_OFFSET} of ${total}`;
    }
    if (state?.status === "open") {
      last = { step: state.step, clicked: state.clicked };
      continue;
    }
    const step = await resumeTour(tab, tour, last);
    if (step >= total) {
      return finished;
    }
    last = { step, clicked: false };
  }
  return `still open at step ${last.step + STEP_NUMBER_OFFSET} of ${total} after ${seconds}s; it stays on the page but no longer follows page loads. Run the same tour with \`--start ${last.step + STEP_NUMBER_OFFSET}\` to keep following it`;
}
