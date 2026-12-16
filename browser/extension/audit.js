export const AUDIT_KEY = "audit";
export const AUDIT_MAX = 200;
const REPEAT_WINDOW_MS = 5000;
const STEP_WINDOW_MS = 60_000;
const LAST = -1;

const sameKind = (left, right) =>
  left.action === right.action && left.site === right.site && left.outcome === right.outcome;

const lastSeen = (entry) => entry.lastAt ?? entry.at;

const isStepOf = (command, entry) =>
  Boolean(command?.intent) &&
  entry.step === true &&
  entry.outcome === "allowed" &&
  command.tab === entry.tab &&
  entry.at - lastSeen(command) < STEP_WINDOW_MS;

export function appendAudit(entries, entry) {
  const list = Array.isArray(entries) ? entries : [];
  const last = list.at(LAST);
  if (isStepOf(last, entry)) {
    return [...list.slice(0, LAST), { ...last, lastAt: entry.at, steps: (last.steps ?? 0) + 1 }];
  }
  const repeatsLast = last && sameKind(last, entry) && entry.at - lastSeen(last) < REPEAT_WINDOW_MS;
  if (repeatsLast) {
    return [...list.slice(0, LAST), { ...last, at: entry.at, count: (last.count ?? 1) + 1 }];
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
