export const AUDIT_KEY = "audit";
export const AUDIT_MAX = 200;
const REPEAT_WINDOW_MS = 5000;

const sameKind = (left, right) =>
  left.action === right.action && left.site === right.site && left.outcome === right.outcome;

/** Repeats within a few seconds share one line with a count, so page-load polling does not push real actions out. */
export function appendAudit(entries, entry) {
  const list = Array.isArray(entries) ? entries : [];
  const last = list.at(-1);
  if (last && sameKind(last, entry) && entry.at - last.at < REPEAT_WINDOW_MS) {
    return [...list.slice(0, -1), { ...last, at: entry.at, count: (last.count ?? 1) + 1 }];
  }
  return [...list, { ...entry, count: 1 }].slice(-AUDIT_MAX);
}

export function hostOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname || parsed.protocol;
  } catch {
    return "";
  }
}
