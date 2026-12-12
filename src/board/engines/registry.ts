import { config } from "../../job/state.ts";

export const ENGINES: Record<string, string> = {
  claude: "claude",
  opencode: "opencode",
  kiro: "kiro-cli",
};
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@#-]{0,99}$/;

export function enabledEngines(): string[] {
  const cfg = config();
  const harness = cfg["harness"];
  const fallback = typeof harness === "string" && harness in ENGINES ? [harness] : ["claude"];
  const allowed = cfg["engines"] ?? fallback;
  return Array.isArray(allowed)
    ? Object.keys(ENGINES).filter((name) => allowed.includes(name))
    : fallback;
}

export const installedEngines = (): string[] =>
  enabledEngines().filter((name) => Bun.which(ENGINES[name] ?? ""));
