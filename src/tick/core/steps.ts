const EXPLORE_STEPS = 30;
const REVIEW_STEPS = 40;
const WRITE_UP_STEPS = 30;

/**
 * The most model turns an agent may take, for the five that only read and write one report. A
 * stage that writes code, or a whole review, has no limit here: cutting it off loses its work, and
 * `pass_timeout` already stops one that hangs.
 */
const STEP_LIMITS: Record<string, number> = {
  explore: EXPLORE_STEPS,
  scope: REVIEW_STEPS,
  "build-review": REVIEW_STEPS,
  report: WRITE_UP_STEPS,
  ship: WRITE_UP_STEPS,
};

export const stepLimit = (sid: string): number | undefined => STEP_LIMITS[sid];
