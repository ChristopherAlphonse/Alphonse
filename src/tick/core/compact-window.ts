const SMALL_TIER_WINDOW = 200_000;
const LARGE_TIER_WINDOW = 640_000;

const TIER_WINDOWS: Record<string, number> = {
  small: SMALL_TIER_WINDOW,
  mid: LARGE_TIER_WINDOW,
  large: LARGE_TIER_WINDOW,
};

/**
 * The auto-compact window, in tokens, for a Claude agent of a model tier. `compact_at` is a
 * percentage of it. With no tier the model is unknown, so this is the large window: Claude Code caps
 * a window at the model's own, so too large is safe, while too small would compact a large model early.
 */
export const tierWindow = (tier = ""): number => TIER_WINDOWS[tier] ?? LARGE_TIER_WINDOW;
