import { config } from "../../job/state.ts";

export const ENGINES: Record<string, string> = { kiro: "kiro-cli" };
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@#-]{0,99}$/;
const FALLBACK = ["kiro"];

export function enabledEngines(): string[] {
  const allowed = config()["engines"] ?? FALLBACK;
  return Array.isArray(allowed)
    ? Object.keys(ENGINES).filter((name) => allowed.includes(name))
    : FALLBACK;
}

export const installedEngines = (): string[] =>
  enabledEngines().filter((name) => Bun.which(ENGINES[name] ?? ""));
